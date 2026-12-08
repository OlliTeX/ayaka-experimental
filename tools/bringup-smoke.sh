#!/usr/bin/env bash
# tools/bringup-smoke.sh — bring-up smoke test for an Overleaf CE deployment.
#
# Sequence (mirrors the texpreview bring-up that caught the real bugs):
#   login -> pages that catch missing-import 500s -> create project ->
#   compile (sibling container exit-0, S3 history growth) -> compose restart
#   -> assert survival (project + content, proven by a post-restart compile).
#
# Credentials come from the environment ONLY — never inline, never committed:
#   SMOKE_BASE_URL    deployment URL            (default: https://localhost)
#   SMOKE_USER         login email              (required)
#   SMOKE_PASS         login password           (required)
#   SMOKE_INSECURE=1   accept self-signed TLS (curl -k)
#   SMOKE_PROJECT_NAME  test project name       (default: smoke-<epoch>)
#   SMOKE_KEEP_PROJECT=1  leave the test project (default: trash it)
#   SMOKE_TEXLIVE_IMAGE  sibling image to assert exit-0 on (default:
#                     ollitex/ayaka-experimental-texlive:2026.1-png2pdf);
#                     set to "" to skip the docker assertion
#   SMOKE_S3_HISTORY_BUCKETS  space-separated bucket names; when set (and
#                     aws cli is available) the script asserts the history
#                     buckets grow across the compile
#   SMOKE_COMPOSE_DIR  when set, run the restart command there mid-run
#                     and re-verify survival after the restart
#   SMOKE_RESTART_CMD  restart command run inside SMOKE_COMPOSE_DIR
#                     (default: docker compose restart — i.e. all services;
#                     scope it, e.g. "docker compose restart overleaf", to
#                     avoid bouncing the whole stack)
#
# Exit code: 0 = all executed checks passed (skips allowed), 1 = any failure.

set -u
BASE="${SMOKE_BASE_URL:-https://localhost}"
USER_NAME="${SMOKE_USER:-}"
PASS="${SMOKE_PASS:-}"
INSECURE="${SMOKE_INSECURE:-0}"
PROJ_NAME="${SMOKE_PROJECT_NAME:-smoke-$(date +%s)}"
KEEP="${SMOKE_KEEP_PROJECT:-0}"
TEXLIVE_IMG="${SMOKE_TEXLIVE_IMAGE-ollitex/ayaka-experimental-texlive:2026.1-png2pdf}"
S3_BUCKETS="${SMOKE_S3_HISTORY_BUCKETS:-}"
COMPOSE_DIR="${SMOKE_COMPOSE_DIR:-}"
RESTART_CMD="${SMOKE_RESTART_CMD:-docker compose restart}"

PASS_N=0; FAIL_N=0; SKIP_N=0
JAR="$(mktemp)"
BODY="$(mktemp)"
SIBFILE="$(mktemp)"
SIBSEEN="$(mktemp)"
trap 'rm -f "$JAR" "$BODY" "$SIBFILE" "$SIBFILE.dbg" "$SIBSEEN"' EXIT

CURL=(-sS)
if [[ "$INSECURE" == "1" ]]; then CURL+=(-k); fi

check() { # check <name> <expected> <actual>
  if [[ "$2" == "$3" ]]; then
    PASS_N=$((PASS_N+1)); printf 'PASS  %s\n' "$1"
  else
    FAIL_N=$((FAIL_N+1)); printf 'FAIL  %s (expected %s, got %s)\n' "$1" "$2" "$3"
  fi
}
skip() { SKIP_N=$((SKIP_N+1)); printf 'SKIP  %s (%s)\n' "$1" "$2"; }
die() { printf 'ERROR %s\n' "$1"; exit 1; }

curl_get()  { curl "${CURL[@]}" -b "$JAR" -c "$JAR" -L --max-time 60 "$@"; }
curl_code() { curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o "$BODY" -w '%{http_code}' --max-time 60 "$@"; }

csrf_from() { # csrf_from <url> -> token (meta tag on app pages, hidden input on /login)
  local html tok
  html=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" --max-time 60 "$1")
  tok=$(echo "$html" | grep -oE 'name="ol-csrfToken"[^>]*content="[^"]+"' | head -1 | sed 's/.*content="//; s/"$//')
  if [[ -z "$tok" ]]; then
    tok=$(echo "$html" | grep -oE 'name="_csrf"[^>]*value="[^"]+"' | head -1 | sed 's/.*value="//; s/"$//')
  fi
  echo "$tok"
}

login() {
  local tok
  tok="$(csrf_from "$BASE/login")"
  [[ -n "$tok" ]] || { echo "no csrf token on /login"; return 1; }
  curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o "$BODY" --max-time 60 -X POST "$BASE/login" \
    -H 'X-Csrf-Token: '"$tok" \
    --data-urlencode '_csrf='"$tok" \
    --data-urlencode "email=$USER_NAME" \
    --data-urlencode "password=$PASS" >/dev/null 2>&1
  # a real session shows up as 200 on /project (not the 302-to-login of anon)
  session_ok
}

project_alive() { # session-authed JSON list contains our project?
  local body
  body=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" --max-time 60 -X POST "$BASE/api/project" \
    -H 'X-Csrf-Token: '"$TOK" -H 'Content-Type: application/json' --data '{}')
  echo "$body" | grep -q "$PID" && echo yes || echo no
}

session_ok() {
  local code
  code=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o /dev/null -w '%{http_code}' --max-time 60 "$BASE/project")
  [[ "$code" == "200" ]]
}

echo "== bring-up smoke: $BASE (user: ${USER_NAME:-<unset>})"
[[ -n "$USER_NAME" && -n "$PASS" ]] || die "set SMOKE_USER and SMOKE_PASS in the environment"

# 1. reachability + login
code=$(curl "${CURL[@]}" -o /dev/null -w '%{http_code}' --max-time 30 "$BASE/login")
check "GET /login reachable" 200 "$code"
if login && session_ok; then
  PASS_N=$((PASS_N+1)); echo "PASS  login"
else
  FAIL_N=$((FAIL_N+1)); echo "FAIL  login (check credentials / instance health)"
  echo; echo "== summary: pass=$PASS_N fail=$FAIL_N skip=$SKIP_N"; exit 1
fi

# 2. session csrf for API calls
TOK="$(csrf_from "$BASE/project")"
[[ -n "$TOK" ]] || die "no csrf token after login"

# 3. pages that catch the missing-import bug class (were 500 ReferenceErrors)
for p in /user/highlight /user/keybind /user/settings /project; do
  code=$(curl_code "$BASE$p")
  check "GET $p = 200" 200 "$code"
done

# 4. create project
code=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o "$BODY" -w '%{http_code}' --max-time 60 \
  -X POST "$BASE/project/new" -H 'X-Csrf-Token: '"$TOK" \
  -H 'Content-Type: application/json' --data '{"projectName":"'"$PROJ_NAME"'"}')
PID=""
if command -v python3 >/dev/null 2>&1; then
  PID=$(python3 -c "
import json,sys
try:
    d=json.load(open('$BODY'))
except Exception:
    sys.exit(0)
def find(o):
    if isinstance(o,dict):
        for k,v in o.items():
            if k in ('project_id','_id','id') and isinstance(v,str) and len(v)==24: return v
            r=find(v)
            if r: return r
    elif isinstance(o,list):
        for v in o:
            r=find(v)
            if r: return r
print(find(d) or '')" 2>/dev/null)
fi
[[ -n "$PID" ]] || PID=$(grep -oE '"(project_id|_id)":"[a-f0-9]{24}"' "$BODY" | head -1 | grep -oE '[a-f0-9]{24}')
check "POST /project/new created a project" yes "$([[ -n "$PID" ]] && echo yes || echo "no: $(head -c 120 "$BODY")")"
[[ -n "$PID" ]] || { echo; echo "== summary: pass=$PASS_N fail=$FAIL_N skip=$SKIP_N"; exit 1; }

# 5. s3 history growth (before compile)
s3_bytes() { # s3_bytes -> total bytes across S3_BUCKETS; empty = not measurable
  command -v aws >/dev/null 2>&1 || { echo ""; return; }
  local total=0 measured=no b out
  for b in $S3_BUCKETS; do
    # aws s3 ls --summarize prints "Total Objects: N" and "Total Size: B"
    out=$(aws s3 ls --summarize --recursive "s3://$b" 2>/dev/null | awk '/Total (Size|Bytes):/{print $3}')
    if [[ "$out" =~ ^[0-9]+$ ]]; then total=$((total+out)); measured=yes; fi
  done
  if [[ "$measured" == "yes" ]]; then echo "$total"; else echo ""; fi
}

# The texlive sibling container may be removed shortly after it exits (or only
# appear during one of the compile phases), so watch for it across ALL compile
# phases: poll fast from before the first compile until just before cleanup,
# record the first exited container that was not already there before the run
# (stale siblings must not fake a pass).
start_sibling_watcher() {
  [[ -n "$TEXLIVE_IMG" ]] && command -v docker >/dev/null 2>&1 || return 0
  docker ps -aq --filter ancestor="$TEXLIVE_IMG" 2>/dev/null | sort > "$SIBSEEN"
  (
    for i in $(seq 1 7200); do
      for cid in $(docker ps -aq --filter ancestor="$TEXLIVE_IMG" 2>/dev/null); do
        if ! grep -qx "$cid" "$SIBSEEN" 2>/dev/null; then
          st=$(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null)
          if [[ "$st" == "exited" ]]; then
            ec=$(docker inspect -f '{{.State.ExitCode}}' "$cid" 2>/dev/null)
            if [[ "$ec" =~ ^-?[0-9]+$ ]]; then
              echo "$ec" > "$SIBFILE"
              [[ -n "${SMOKE_DEBUG:-}" ]] && echo "$i $cid ec=$ec" >> "$SIBFILE.dbg"
              exit 0
            fi
          fi
        fi
      done
      [[ -n "${SMOKE_DEBUG:-}" ]] && echo "$i" >> "$SIBFILE.dbg"
      sleep 0.5
    done
  ) >/dev/null 2>&1 &
  SIB_WATCHER=$!
}
stop_sibling_watcher() {
  [[ -n "${SIB_WATCHER:-}" ]] || return 0
  kill "$SIB_WATCHER" 2>/dev/null
  wait "$SIB_WATCHER" 2>/dev/null
  SIB_WATCHER=""
}
S3_BEFORE=""
if [[ -n "$S3_BUCKETS" ]]; then S3_BEFORE="$(s3_bytes)"; fi

# 6. compile (retry the in-progress statuses like the UI does)
start_sibling_watcher
compile_status=""
for attempt in $(seq 1 60); do
  code=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o "$BODY" -w '%{http_code}' --max-time 300 \
    -X POST "$BASE/project/$PID/compile" -H 'X-Csrf-Token: '"$TOK")
  if [[ "$code" == "200" ]]; then
    compile_status=$(python3 -c "
import json
try: print(json.load(open('$BODY')).get('status',''))
except Exception: print('')" 2>/dev/null)
    [[ -z "$compile_status" ]] && compile_status=$(grep -oE '"status":"[^"]*"' "$BODY" | head -1 | sed 's/.*:"//; s/"$//')
    case "$compile_status" in
      too-recently-compiled|compile-in-progress|"") sleep 2; continue ;;
      *) break ;;
    esac
  else
    sleep 2
  fi
done
check "POST /project/:id/compile -> success" success "$compile_status"
if [[ "$compile_status" != "success" ]]; then
  echo "      compile response: $(head -c 200 "$BODY")"
fi

# 7. (the sibling-container check is evaluated at the very end — the watcher
#    must cover BOTH compile phases, including the post-restart one)

# 8. s3 history growth across the compile
if [[ -n "$S3_BUCKETS" ]]; then
  S3_AFTER="$(s3_bytes)"
  if [[ -n "$S3_BEFORE" && -n "$S3_AFTER" && "$S3_BEFORE" != "$S3_AFTER" ]]; then
    PASS_N=$((PASS_N+1)); echo "PASS  s3 history buckets grew ($S3_BEFORE -> $S3_AFTER bytes)"
  elif [[ -z "$S3_BEFORE" || -z "$S3_AFTER" ]]; then
    skip "s3 history growth" "aws cli unavailable or buckets not measurable"
  else
    FAIL_N=$((FAIL_N+1)); echo "FAIL  s3 history buckets did not grow ($S3_BEFORE -> $S3_AFTER)"
  fi
fi

# 9. restart survival (optional): compose restart -> re-login -> compile again
if [[ -n "$COMPOSE_DIR" ]]; then
  echo "-- restarting via: $RESTART_CMD (in $COMPOSE_DIR)"
  (cd "$COMPOSE_DIR" && sh -c "$RESTART_CMD" >/dev/null 2>&1) || echo "WARN  restart command failed"
  ok=""
  for i in $(seq 1 60); do
    code=$(curl "${CURL[@]}" -o /dev/null -w '%{http_code}' --max-time 10 "$BASE/login" 2>/dev/null)
    if [[ "$code" == "200" ]]; then ok=1; break; fi
    sleep 5
  done
  check "instance back after restart (/login 200)" 200 "${code:-timeout}"
  if [[ -n "$ok" ]] && login && session_ok; then
    PASS_N=$((PASS_N+1)); echo "PASS  re-login after restart"
    TOK="$(csrf_from "$BASE/project")"
    code=$(curl_code "$BASE/project/$PID/details" 2>/dev/null)
    alive=$(project_alive)
    [[ "$alive" == "yes" ]] && { PASS_N=$((PASS_N+1)); echo "PASS  project survives restart"; } \
      || { FAIL_N=$((FAIL_N+1)); echo "FAIL  project missing after restart (details code $code)"; }
    for p in /user/highlight /user/keybind; do
      code=$(curl_code "$BASE$p"); check "GET $p = 200 after restart" 200 "$code"
    done
    # content survival proof: docstore content feeds the compile; a successful
    # post-restart compile means the text survived the restart
    compile_status=""
    for attempt in $(seq 1 60); do
      code=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o "$BODY" -w '%{http_code}' --max-time 300 \
        -X POST "$BASE/project/$PID/compile" -H 'X-Csrf-Token: '"$TOK")
      if [[ "$code" == "200" ]]; then
        compile_status=$(python3 -c "
import json
try: print(json.load(open('$BODY')).get('status',''))
except Exception: print('')" 2>/dev/null)
        [[ -z "$compile_status" ]] && compile_status=$(grep -oE '"status":"[^"]*"' "$BODY" | head -1 | sed 's/.*:"//; s/"$//')
        case "$compile_status" in
          too-recently-compiled|compile-in-progress|"") sleep 2; continue ;;
          *) break ;;
        esac
      else
        sleep 2
      fi
    done
    check "post-restart compile -> success (content survived)" success "$compile_status"
  fi
fi

# 9b. sibling container exit code — from the watcher (covers both compiles)
stop_sibling_watcher
if [[ -n "$TEXLIVE_IMG" ]] && command -v docker >/dev/null 2>&1; then
  EC=$(cat "$SIBFILE" 2>/dev/null)
  if [[ -n "$EC" ]]; then
    check "texlive sibling container exit code" 0 "$EC"
  else
    skip "texlive sibling container" "not observed during compile (ephemeral sibling — check docker events on the host)"
  fi
fi

# 10. cleanup
if [[ "$KEEP" == "1" ]]; then
  skip "trash test project" "SMOKE_KEEP_PROJECT=1 (project $PID kept)"
else
  code=$(curl "${CURL[@]}" -b "$JAR" -c "$JAR" -o /dev/null -w '%{http_code}' --max-time 60 \
    -X POST "$BASE/project/$PID/trash" -H 'X-Csrf-Token: '"$TOK")
  check "POST /project/:id/trash (cleanup)" 200 "$code"
fi

echo
echo "== bring-up smoke summary: pass=$PASS_N fail=$FAIL_N skip=$SKIP_N"
[[ "$FAIL_N" -eq 0 ]] || exit 1
exit 0
