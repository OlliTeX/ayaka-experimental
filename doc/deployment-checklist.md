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

- **Topology (owner directive 2026-12-26): SINGLE-CONTAINER IS PERMANENT.**
  The standard deployment image is the `server-ce`-lineage monolith
  (`ollitex/ayaka-experimental-main`, runit `my_init` tree): ONE app
  container runs web + every companion service (chat, clsi, clsi-typst,
  docstore, document-updater, filestore, history-v1, linked-url-proxy,
  notifications, project-history, real-time, third-party-datastore) as
  runit services; the in-image nginx serves pages on `:80` (→ web-api
  `:4000`), while `:3000` is the metrics-only router. Deployments must NOT
  regress to a split companion set (owner saw split companions in
  `docker ps` on 2026-12-26 and rejected them). The per-service images
  (`services/<name>/Dockerfile`) exist ONLY for the develop dev stack's
  fast iteration loop (bind-mounted sources, per-service restart) — that
  stack is a dev harness, not a deployment topology. Historical note: an
  earlier "main is web-only by contract" arrangement (companions run from
  their own images; PnP declaration failures when running companions from
  the web-only image, peer-observed 2026-12-23) is superseded — the
  monolith's PnP map covers every companion (boot-gate verified 2026-12-26:
  project-history :3054, history-v1 :3100, real-time :3026 all up inside
  the one container).

- The final web image stage ships **all** `libraries/` and `services/` sources
  (`COPY libraries/`, `COPY services/`). The deps stage copies only workspace
  manifests for yarn resolution; any workspace package the web runtime imports
  must have its source present or Yarn PnP resolution crash-loops boot
  (`notification-preferences`, `services/nextcloud-sync`, 2026-12-23). Do not
  reintroduce curated per-package COPY lists or upstream's
  `rm -rf modules/server-ce-scripts` line.

## Data-dir bind mounts (www-data EACCES on the monolith)

The single-container monolith's internal services run as `www-data` and
`mkdir` their data dirs at boot (web data/uploads, clsi + clsi-typst
compiles/output/cache). If those paths are not www-data-writable in the
deployment layout, boot or first compile fails EACCES. Mount host dirs over
them — texpreview 2026-12-26 (peer report) needed exactly these two families
on the cycle stack:

| host dir | container path(s) | contents |
|---|---|---|
| `./webdata` | `/overleaf/services/web/data` | web data / user uploads |
| `./clsidata` | clsi data paths (compiles/output/cache) | TeX compile state |
| `./clitypstdata` | clsi-typst data paths | Typst compile state |

The develop stack mounts equivalents (`develop/docker-compose.yml`):
`web-data` named volume → `/overleaf/services/web/data`,
`${PWD}/compiles` + `${PWD}/output` → clsi and clsi-typst compile/output
dirs, `filestore-uploads` named volume → `/overleaf/services/filestore/uploads`.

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

Git-bridge: the Java service has been REPLACED by the owner's Golang
implementation (in-repo: go/ + cmd/gitbridge at the repo root,
`services/git-bridge/` holds only the Dockerfile). Contract changes vs the Java
service:

- config is a JSON file at `/conf/runtime.json` (mount it), NOT `GIT_BRIDGE_*`
  env vars; schema per `develop/gitbridge-runtime.json` /
  `tests/e2e/gitbridge-runtime.json` (`apiBaseUrl`, `postbackBaseUrl`,
  `oauth2Server`, `rootGitDirectory`, `repoStore`, `swapStore`,
  `sqliteHeapLimitBytes`, optional `internalPort` default 8001);
- two listeners: public 8000 (smart-HTTP + gated observability) and internal
  8001 (open `/metrics`, `/diags` only) — do not publish 8001 on the host;
- public observability is basic-auth gated (anon 401), matching the Java grid;
- write-path gating uses an on-disk proc-receive hook: `serve()` installs the
  shim (`#!/bin/sh\nexec <binary> hook`) plus `receive.procreceiverefs` (the
  snake-case spell; `receive.procReceiveRefs` is a no-op on git 2.53) and
  `receive.denyCurrentBranch=ignore` on every resolved repo. A deployment that
  serves git over a transport that bypasses the bridge (e.g. direct ssh) needs
  the same shim installed manually.

Build: `make build-git-bridge` from `server-ce/` (context = monorepo root).
Develop stack: `develop/docker-compose.yml` builds it from the root context and
mounts `develop/gitbridge-runtime.json`.

### Canonical git-bridge compose snippet (single-container deployments)

```yaml
  git-bridge:
    image: ollitex/ayaka-experimental-git-bridge:6.4.2  # or :latest / per-SHA
    # The Go image's CMD is `git_bridge serve /conf/runtime.json` — do NOT
    # override command with the old Java /server-pro-start.sh.
    expose:
      - "8000"                    # public smart-HTTP + gated observability
    ports:
      - "127.0.0.1:8000:8000"     # host exposure optional; 8001 is NEVER
                                   # published (internal metrics/diags only)
    volumes:
      - ./gitbridge-runtime.json:/conf/runtime.json:ro
      - ./data/git-bridge:/data/git-bridge
```

runtime.json keys that deployments get wrong (verified 2026-12-26):

- `apiBaseUrl` — the WEB API base the bridge dials for the snapshot/sync
  flow (`snapshot.SetAPIBaseURL`). In the SINGLE-CONTAINER monolith layout
  that is `http://overleafserver:4000/api/v0/` (web-api), **not** `:3000`
  (metrics-only router; probed: `:3000/api/v0/user/details` → 404, `:4000/...`
  → 302). The develop split stack differs: its web app runs on `:3000`, so
  `http://web:3000/api/v0/` is correct THERE.
- `oauth2Server` — the PUBLIC base URL users' git clients are redirected to
  (e.g. `https://texpreview.neuro.uni-bremen.de`), not an internal address.
- `postbackBaseUrl` — how the bridge reaches ITSELF for postbacks
  (`http://git-bridge:8000` on the compose network).
- `internalPort` (default 8001) — keep internal: compose `expose` only,
  never `ports:`; git-bridge 6.4.1 release notes require 8001 reachable from
  the Server Pro container for postbacks, which the compose network provides.
