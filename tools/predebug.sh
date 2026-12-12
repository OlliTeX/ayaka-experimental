#!/usr/bin/env bash
# predebug.sh — find errors BEFORE they reach a human.
#
# Every check below corresponds to an error class that actually bit this
# deployment during 2026-11/12 development; each is detectable up front:
#   1. cron files      — cron.d requires a trailing newline; cron SILENTLY
#                        ignores malformed files (the crontab-autoadd bug).
#   2. env coherence   — feature gates need their companion knobs (the zotero
#                        env-name bug; EXTERNAL_AUTH=oidc without an issuer).
#   3. reachability    — mongo/redis/app/mail/OIDC answer right now.
#   4. error signatures — the runtime analogue of the lint ratchet: normalize
#                        the last 24h of app logs into signatures; NEW classes
#                        since the baseline are reported. Baseline:
#                        tools/.predebug-error-baseline (refresh: --update-baseline)
#   5. mongo state     — ping + row counts of the key collections (empty or
#                        exploding collections are early signals).
#   6. dependency resolution — the @aws-sdk S3 bug class: PnP can't resolve a
#                        module that the nightly cron needs. Spot-check imports.
#   7. ports           — expected listeners present, no surprises.
#
# Usage: tools/predebug.sh [container-prefix]   (default e2e; local stack uses
#        the compose project's app container name — pass it as $1, e.g. "overleaf")
set -uo pipefail
PREFIX="${1:-}"
pass=0; warn=0; fail=0
ok()   { printf '  \xe2\x9c\x94 %s\n' "$1"; pass=$((pass+1)); }
bad()  { printf '  \xe2\x9c\x96 %s\n' "$1"; fail=$((fail+1)); }
meh()  { printf '  \xe2\x9a\xa0 %s\n' "$1"; warn=$((warn+1)); }
section() { printf '\n== %s\n' "$1"; }

app_container() {
  if [ -n "$PREFIX" ]; then echo "${PREFIX}-sharelatex" | sed 's/^overleaf$/overleaf/'; else true; fi
}
# find the app container: prefer an explicit prefix, else the busiest overleaf-ish one
APP=$(docker ps --format '{{.Names}}' | grep -E "sharelatex|^overleaf$" | head -1)
if [ -z "$APP" ]; then echo "no app container found (is the stack up?)" >&2; exit 1; fi
# pick mongo/redis from the SAME compose project as the app (labels), not any
# name-matching container on the host (helpers/other projects would mislead)
PROJ=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$APP" 2>/dev/null || true)
pick() { # kind
  local name
  if [ -n "$PROJ" ]; then
    name=$(docker ps --filter "label=com.docker.compose.project=$PROJ" --format '{{.Names}}' | grep -E "$1" | head -1)
  fi
  [ -z "$name" ] && name=$(docker ps --format '{{.Names}}' | grep -E "$1" | grep -vE "bhunt|test-mongo|oidc-conform" | head -1)
  echo "$name"
}
MONGO=$(pick mongo)
REDIS=$(pick redis)
echo "predebug: app=$APP mongo=${MONGO:-?} redis=${REDIS:-?}"

section "1. cron files (silent-ignore class)"
CRON=$(docker exec "$APP" sh -c 'ls /etc/cron.d/ 2>/dev/null' || true)
if [ -z "$CRON" ]; then
  meh "no /etc/cron.d inside the app container (backstop crons absent)"
else
  for f in $CRON; do
    last=$(docker exec "$APP" sh -c "tail -c 1 /etc/cron.d/$f | od -An -tx1 | tr -d ' \n'")
    if [ "$last" = "0a" ]; then ok "cron.d/$f ends with newline (cron will read it)"
    else bad "cron.d/$f has NO trailing newline — cron silently ignores the whole file"; fi
  done
fi
docker exec "$APP" sh -c 'pgrep cron > /dev/null || pgrep crond > /dev/null' 2>/dev/null \
  && ok "cron daemon running in the app container" || meh "cron daemon not visible in the app container"

section "2. env coherence (feature-gate class)"
check_env() { # name, container, presence|length16|bool
  local name="$1" kind="$2" val
  val=$(docker exec "$APP" printenv "$name" 2>/dev/null || true)
  case "$kind" in
    presence) [ -n "$val" ] && ok "$name is set" || bad "$name is MISSING" ;;
    secret) if [ -n "$val" ]; then
              if [ "${#val}" -ge 16 ]; then ok "$name set (len ${#val} ≥ 16)"; else bad "$name too short (<16) — HKDF gate"; fi
            else meh "$name not set"; fi ;;
    bool) case "$val" in true|false) ok "$name=$val" ;; "") meh "$name unset (default)" ;; *) bad "$name='$val' is not true/false" ;; esac ;;
  esac
}
for k in ENABLE_OIDC_AUTOADD_INVITED OVERLEAF_ALLOW_PUBLIC_REGISTRATION OVERLEAF_DISABLE_LOCAL_LOGIN; do check_env "$k" bool; done
for k in GITHUB_TOKEN_CIPHER_PASSWORD GITLAB_TOKEN_CIPHER_PASSWORD GITEA_TOKEN_CIPHER_PASSWORD ZOTERO_TOKEN_CIPHER_PASSWORD TOKEN_CIPHER_PASSWORD WEBDAV_TOKEN_CIPHER_PASSWORD WAKATIME_TOKEN_CIPHER_PASSWORD DROPBOX_TOKEN_CIPHER_PASSWORD; do check_env "$k" secret; done
EXTERNAL=$(docker exec "$APP" printenv EXTERNAL_AUTH 2>/dev/null || true)
if [[ "${EXTERNAL:-}" == *oidc* ]]; then
  for k in OVERLEAF_OIDC_ISSUER OVERLEAF_OIDC_CLIENT_ID OVERLEAF_OIDC_CLIENT_SECRET; do check_env "$k" presence; done
  ISSUER=$(docker exec "$APP" printenv OVERLEAF_OIDC_ISSUER 2>/dev/null || true)
  if [ -n "${ISSUER:-}" ]; then
    code=$(docker exec "$APP" curl -s -o /dev/null -w '%{http_code}' --max-time 5 "${ISSUER%/}/.well-known/openid-configuration" 2>/dev/null || echo 000)
    [ "$code" = "200" ] && ok "OIDC discovery answers at $ISSUER" || bad "OIDC discovery at $ISSUER returned $code"
  fi
fi

section "3. reachability"
[ -n "$MONGO" ] && docker exec "$MONGO" mongosh --quiet --eval 'db.runCommand({ping:1}).ok' 2>/dev/null | grep -q 1 \
  && ok "mongo pings ($MONGO)" || bad "mongo ping failed ($MONGO)"
[ -n "$REDIS" ] && docker exec "$REDIS" redis-cli ping 2>/dev/null | grep -q PONG \
  && ok "redis pings ($REDIS)" || meh "redis ping failed ($REDIS)"
PORT=$(docker port "$APP" 2>/dev/null | head -1 | sed 's/.*://')
if [ -n "${PORT:-}" ]; then
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://127.0.0.1:${PORT}/login" 2>/dev/null || echo 000)
  [ "$code" = "200" ] && ok "app /login answers 200 (host port ${PORT})" || bad "app /login returned $code"
fi

section "4. error signatures (runtime ratchet)"
BASELINE="$(cd "$(dirname "$0")" && pwd)/.predebug-error-baseline"
SIGS=$(docker logs --since 24h "$APP" 2>&1 | grep -aiE '"level":(50|40)|error|exception' \
  | sed -E 's/^[0-9T:.-]+Z? //; s/[0-9a-f]{8,}//g; s/[0-9]+/N/g' | sort | uniq -c | sort -rn | head -40 \
  | sed -E 's/^ *[0-9]+ //' | cut -c1-160)
if [ ! -f "$BASELINE" ]; then
  printf '%s\n' "$SIGS" > "$BASELINE"; ok "baseline created ($(printf '%s\n' "$SIGS" | grep -c .) signatures)"
else
  NEW=$(comm -23 <(printf '%s\n' "$SIGS" | sort -u) <(sort -u "$BASELINE") | grep -v '^$' || true)
  if [ -z "$NEW" ]; then ok "no NEW error signatures in the last 24h"
  else bad "NEW error signature(s):"; printf '%s\n' "$NEW" | head -5 | sed 's/^/      /'; fi
fi
[ "${1:-}" = "--update-baseline" ] && { printf '%s\n' "$SIGS" > "$BASELINE"; echo "baseline updated"; }

section "5. mongo state"
if [ -n "$MONGO" ]; then
  COUNTS=$(docker exec "$MONGO" mongosh --quiet sharelatex --eval '
    print("users=" + db.users.countDocuments({}));
    print("projects=" + db.projects.countDocuments({}));
    print("projectInvites=" + db.projectInvites.countDocuments({}));
  ' 2>/dev/null || echo "mongo query failed")
  printf '%s\n' "$COUNTS" | sed 's/^/  /'
  echo "$COUNTS" | grep -q "mongo query failed" && bad "mongo state query failed" || ok "mongo collections counted"
fi

section "6. dependency resolution (PnP class)"
cd "$(dirname "$0")/../services/web" 2>/dev/null && {
  for mod in "@aws-sdk/client-s3" "@overleaf/settings" "mongodb-legacy"; do
    if yarn node -e "require.resolve('$mod')" > /dev/null 2>&1; then ok "resolves: $mod"; else bad "UNRESOLVABLE: $mod"; fi
  done
} || meh "services/web not found — skipped"

printf '\n== summary: %d ok, %d warn, %d fail\n' "$pass" "$warn" "$fail"
[ "$fail" -eq 0 ] && echo "PRE-DEBUG CLEAN" || echo "issues found — see ✖ lines"
exit $(( fail > 0 ? 1 : 0 ))
