# Deployment environment checklist (split-container / cycle stacks)

Facts that deployment-side stacks rediscover the hard way. Verified live on the
texpreview cycle stack 2026-12-23 (peer agent report) and on the develop stack.

## Binding and ports (upstream defaults)

- `internal.web.host` defaults to `LISTEN_ADDRESS || 127.0.0.1`
  (`services/web/config/settings.defaults.js`). Loopback-only binding breaks a
  **split-container** deployment where nginx runs in its own container: set
  `LISTEN_ADDRESS=0.0.0.0` for the web container (container port publishing is
  still controlled by compose, so this does not expose anything beyond the
  compose network).
- `internal.web.port` defaults to `WEB_PORT || 3000`. If your nginx upstream
  expects `:80`, either repoint the upstream to `3000` or set `WEB_PORT=80`.
- **Production-layout images serve pages through their in-image nginx**
  (`server-ce/nginx/overleaf.conf`: `location /` → `127.0.0.1:4000` = web-api).
  Container port `3000` is therefore NOT the public page port in that layout:
  a direct `:3000` probe hits the metrics-only express router (404 on page
  routes, 200 on `/metrics`) and looks like missing routes. Boot-gate probes
  against production-layout images must target the nginx port (`:80`, or the
  mapped host port); the develop stack differs (develop-web image runs app.mjs
  directly on `:3000`, no nginx split).

## Required secrets and gates

- `SESSION_SECRET` is hard-required at boot (`services/web/app/src/server.mjs`
  fails fast without it). Generate a per-deployment value; `develop/.env.sample`
  carries the placeholder and `develop/docker-compose.yml` falls back to `foo`
  for local use only.
- `ADMIN_PRIVILEGE_AVAILABLE=true` gates `/admin*` routes
  (`Settings.adminPrivilegeAvailable`, upstream merge `e82a053c85`). Without it
  even site-admin users get `/restricted` on admin pages.

## Inert knobs (do not rely on them)

- `SANDBOXED_COMPILES`, `SANDBOXED_COMPILES_SIBLING_CONTAINERS` and
  `DOCKER_RUNNER` are **inert**: sandboxed compiles are hardcoded ON in
  `services/clsi/config/settings.defaults.cjs` and
  `services/clsi-typst/config/settings.defaults.cjs` (owner item F, 2026-12).
  Leaving legacy `true` values in compose is harmless; removing them is cleaner.

## Image build contract

- **Topology**: the `ayaka-experimental-main` image is web-only by contract
  (`CMD node app.mjs`); its Yarn PnP map is focused on `@overleaf/web`, so
  companion services (chat, clsi, clsi-typst, docstore, document-updater,
  filestore, history-v1, linked-url-proxy, notifications, project-history,
  real-time, third-party-datastore) must run from their OWN per-service
  images (`services/<name>/Dockerfile`), exactly as
  `develop/docker-compose.yml` does. Running companions from the web image
  fails PnP declaration checks ("@overleaf/metrics isn't declared in your
  dependencies", peer-observed 2026-12-23). The supported single-container
  topology is the `server-ce` lineage image (runit `my_init` tree).

- The final web image stage ships **all** `libraries/` and `services/` sources
  (`COPY libraries/`, `COPY services/`). The deps stage copies only workspace
  manifests for yarn resolution; any workspace package the web runtime imports
  must have its source present or Yarn PnP resolution crash-loops boot
  (`notification-preferences`, `services/nextcloud-sync`, 2026-12-23). Do not
  reintroduce curated per-package COPY lists or upstream's
  `rm -rf modules/server-ce-scripts` line.

## Feedback delivery

- The feedback form (settings rail entry + section) delivers **email only** to
  `Settings.adminEmail` with attachments; there is no Mongo collection or admin
  page by design (owner item D).
- The admin address reads `ADMIN_EMAIL` **or** `OVERLEAF_ADMIN_EMAIL` (the
  fallback was added 2026-12-23 after the cycle stack's `OVERLEAF_ADMIN_EMAIL`
  silently no-oped against a build that read only `ADMIN_EMAIL`).
- Actual delivery also needs a working SMTP transport; with no transport the
  mailer logs `Would send email if enabled.` and every mail (not just feedback)
  is a no-op. `mail options log to: placeholder@example.com` in web.log is the
  same symptom: the address env key was not mapped.
## Split-topology env contract (compiled from the texpreview peer, 2026-12-24)

Every key below was rediscovered by pain in at least one deployment; set them
from the shared `.env` and map them into every compose file that needs them.

| key | consumer(s) | note |
|---|---|---|
| `SESSION_SECRET` | web | hard-require; boot crash without it |
| `OVERLEAF_INVITE_TOKEN_SECRET` | web | hard-require (secret gate script) |
| `ADMIN_PRIVILEGE_AVAILABLE` | web | `true` unlocks `/admin*` for admins |
| `PUBLIC_URL` (+ legacy `OVERLEAF_SITE_URL`) | web | `PUBLIC_URL` is the live key; keep both in sync or OIDC `redirect_uri` breaks |
| `NODE_ENV` | web | `production` for public deploys |
| `WEB_API_USER` / `WEB_API_PASSWORD` | web + every companion that dials the private API | one pair everywhere |
| `OVERLEAF_MONGO_URL` / `OVERLEAF_REDIS_HOST` | web (image-baked `/etc/overleaf/settings.js`) | the **prefixed** names are what the image's baked settings read; unprefixed `MONGO_URL`/`REDIS_HOST` are read by the defaults file — set both families |
| `MONGO_HOST` | mongo-utils | split-topology key; the conn-string fallback honours it |
| `LISTEN_ADDRESS=0.0.0.0` | every companion | companions bind loopback by default → cross-container fetch fails |
| `WEB_HOST` / `WEB_PORT` | real-time, chat, document-updater, project-history, tpds | without them companions dial 127.0.0.1:3000 → "Could not connect to collaboration server" |
| `HISTORY_REDIS_HOST`, `QUEUES_REDIS_HOST`, `MONGO_CONNECTION_STRING` | history-v1 | node-config names; boot crash otherwise |
| `LINKED_URL_PROXY_HOST` | linked-url-proxy | bind-name differs from `LISTEN_ADDRESS` per service |
| `DROPBOX_TOKEN_CIPHER_PASSWORD(+_LABEL)` | tpds + web | must be identical on both |
| `SANDBOXED_COMPILES_HOST_DIR(_CACHE)` | clsi | boot throw names whichever alias is missing; message now lists all three accepted aliases |
| `TEX_LIVE_DOCKER_IMAGE` / `TEXLIVE_IMAGE`, `PNG2PDF_IMAGE`, `PANDOC_IMAGE`, `PDFTOCAIRO_IMAGE` | clsi | override stale upstream `quay.io` 2017-era defaults from `.env` |
| email `parameters` + `fromAddress` | web | defaults ship the block commented-out; an empty From envelope trips the uni-bremen milter (`451 pymilter untrapped exception`) |

Compose wiring notes: split compose files need an explicit shared external network
(the single-default-network assumption does not hold across files);
`docker compose restart` does **not** apply env changes — recreate; `.env`
interpolation is top-down (define before first use); edge nginx needs the web
port (3000), a `/socket.io/` route to real-time 3026, and the clsi-nginx conf
extracted from the image templates.

Git-bridge (ON HOLD, owner decision 2026-12-24 — see TODO-523ff4d4): upstream
6.4.1 splits the internal API to `GIT_BRIDGE_INTERNAL_PORT` (8001); postback
base URL must target 8001 and the `/git/` proxy stays on 8000. Our replacement
is the owner's Go implementation; until it lands, single-port 8000 with
`GIT_BRIDGE_POSTBACK_BASE_URL=http://git-bridge:8000` remains the working
contract (texpreview field-verified).
