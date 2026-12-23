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