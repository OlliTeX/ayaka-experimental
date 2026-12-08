# Deployment pitfalls (observed during bring-up, 2026-12)

Hard-won items from standing up a fresh deployment; each was hit for real.

## Images & registries

- TeX Live year images live on Docker Hub under
  `ollitex/ayaka-experimental-texlive` with flat tags (`2026.1-png2pdf`,
  `base-2026`, `base-24.04`, …) — **not** a nested `/texlive-full` path.
- The tlnet snapshot data image (`ollitex/ayaka-experimental-tlnet-cache:<year>`)
  is provisioned locally: `python3 texlive/TlnetCache/fetch_tlnet.py <YYYY/MM/DD>
  texlive/TlnetCache && make texlive-tlnet-cache-<year>` (mirrors the official
  texlive.info archive). Year targets guard with a clear error when it is
  missing. Nothing in the build chain depends on ghcr.io anymore.

## Services & ports

- **TPDS** (third-party datastore) is a runit service inside the web image,
  gated on `DROPBOX_ENABLED=true`. It listens on `127.0.0.1:3002` — the web
  module's default — so `TPDS_HOST` is not needed for same-container setups.
  It reads `MONGO_URL`/`MONGO_HOST` (NOT `OVERLEAF_MONGO_URL`) and
  `WEB_API_USER`/`WEB_API_PASSWORD`.
- **git-bridge**: `GIT_BRIDGE_API_BASE_URL` must point at the web app's
  `:3000` (`WEB_PORT` default), **not** `:80`.
- Two runit web services run the same app: `web-overleaf` (pages) and
  `web-api-overleaf` (JSON API). Runtime crashes land in
  `/var/log/overleaf/web.log` / `web-api.log`, not always in `docker logs`.

## OAuth provider consoles — callback paths to register

| Provider | Callback path | Notes |
| --- | --- | --- |
| Zotero | `/user/zotero/oauth/callback` | OAuth **1.0a**, Browser type |
| Mendeley | `/user/mendeley/oauth/callback` | |
| GitHub | `/user/github-sync/oauth2/callback` | keep token expiration **off** — the module never refreshes |
| Dropbox | `/user/dropbox/oauth/callback` | requires `DROPBOX_ENABLED=true` + secrets below |

## Secrets & cipher passwords

- Required-at-startup (enforced by `server-ce/init_scripts/000_check_missing_secrets.sh`,
  which now refuses to start with instructions): `OVERLEAF_INVITE_TOKEN_SECRET`
  always; `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, `DROPBOX_TOKEN_CIPHER_PASSWORD`
  when `DROPBOX_ENABLED=true`.
- Optional per-provider cipher passwords: `GITHUB_/GITLAB_/GITEA_TOKEN_CIPHER_PASSWORD`,
  `WEBDAV_TOKEN_CIPHER_PASSWORD`, `ZOTERO_TOKEN_CIPHER_PASSWORD`,
  `MENDELEY_CIPHER_PASSWORD` (note: no `TOKEN` in the Mendeley name),
  `WAKATIME_TOKEN_CIPHER_PASSWORD`; `TOKEN_CIPHER_PASSWORD` is a generic
  fallback picked up by the Zotero and WakaTime helpers. Without env values,
  Zotero/Mendeley/WakaTime auto-generate key files on the data volume
  (`/var/lib/overleaf/data/.*cipher*`) — they survive container recreation but
  not volume loss; env vars are the durable choice.
- The password **format is irrelevant** — it is HKDF-SHA512 input-keying
  material (`libraries/access-token-encryptor`); only length ≥ 16 is enforced.
  `openssl rand -hex 32` recommended (shell/`.env`-safe). Generate each secret
  independently.
- **Rotating any cipher password or `OVERLEAF_INVITE_TOKEN_SECRET` invalidates
  previously stored tokens** — users must re-link/re-auth once. The WebDAV
  module supports smooth rotation via `WEBDAV_TOKEN_CIPHER_PREVIOUS_LABEL` /
  `WEBDAV_TOKEN_CIPHER_PREVIOUS_PASSWORD`.
- LLM: no import-time secret requirement (the module loads without keys);
  gating is `LLM_ENABLED=true` (+ `LLM_ALLOW_USER_SETTINGS=true` for BYO
  routes).
- WakaTime is enabled by default; heartbeats from users who never linked an
  account are now silent no-ops (they used to error-log per heartbeat).

## Environment & host

- Env values containing spaces or commas must be **quoted** in any `.env`
  that gets sourced by a shell.
- Host firewalls: Docker published ports need both an INPUT allow and a route
  allow for DNAT'd traffic when the firewall's default-routed policy is deny.

## Lint & CI

- `no-undef` is now enforced for JS/`.mjs` files (`eslint.config.mjs`) — it
  catches missing-import 500s like the two fixed on 2026-12-07
  (`UserSettingsHelper` in `UserPagesController.mjs` → `/user/highlight`,
  `/user/keybind`; `serializeMendeleyDocument` in `MendeleyApiClient.mjs`).
  The ratchet (`node tools/lint-ratchet.mjs`, baseline
  `.eslint-baseline.json`) fails CI on any new finding per rule; refresh with
  `--update` only after fixing or deliberately accepting.
- Suggested next: a bring-up smoke script (login → create project → compile →
  assert an entity survives a container restart) — it would have caught the
  missing-import 500s and image-tag mistakes in minutes.

## Bring-up smoke script

`tools/bringup-smoke.sh` implements the sequence that caught the real bugs:
login → the missing-import pages (`/user/highlight`, `/user/keybind`) →
create project → compile (sibling-container exit code, S3 history growth) →
`docker compose restart` → assert the project and its content survive (a
successful post-restart compile proves the docstore content survived). Env-driven:
`SMOKE_BASE_URL`, `SMOKE_USER`/`SMOKE_PASS` (credentials from the environment
only), `SMOKE_INSECURE=1` for self-signed TLS, optional `SMOKE_S3_HISTORY_BUCKETS`,
`SMOKE_TEXLIVE_IMAGE`, `SMOKE_COMPOSE_DIR` + `SMOKE_RESTART_CMD`.

## Pruning "obsolete" images — check config references first

Deleting old local images is only safe after checking what running deployments
reference **by name in their config** — e.g. the local deployment's
`ALL_TEX_LIVE_DOCKER_IMAGES` pointed at `git.fb1.uni-bremen.de/davrot/texlive-full:*`
tags; pruning them broke compiles until the tags were restored. Container-level
`docker ps` checks do not catch config-level references.
