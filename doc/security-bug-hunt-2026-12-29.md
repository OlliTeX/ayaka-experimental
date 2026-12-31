# Whole-project security and bug-hunt audit — 2026-12-29

## Scope and approval boundary

This audit covered authentication/authorization, input validation and path traversal, SSRF, upload boundaries, injection and secret exposure, race conditions, deletion/restore flows, and compile/git-bridge trust boundaries. Reproductions used disposable develop/e2e stacks and fixtures only. No production data, production configuration, deployment, registry publication, history rewrite, or premium enablement was performed.

## Confirmed findings and fixes

### 1. Git-bridge snapshot URL trust boundary (SSRF)

`postSnapshot` accepted caller-supplied `files[].url` and `postbackUrl` and passed them to `FileWriter.writeUrlToDisk` / `fetchJson`, allowing a project writer to make the web process contact arbitrary hosts or internal paths.

Added `services/web/modules/git-bridge/app/src/SnapshotUrlValidation.mjs` and wired it into `GitBridgeApiController.mjs` before the 202 acceptance path. The validator now requires:

- an explicitly configured git-bridge/public origin (not an arbitrary host);
- the project ID in the URL path;
- the exact postback shape `/api/<project>/<key>/postback` (an optional base path is allowed);
- changed-file shape `/api/<project>/<uuid>?key=<same-postback-key>`;
- HTTP(S) only, no URL hash, no extra query parameters, and safe path segments.

Invalid requests return 400 `invalidFiles` before any file download, project mutation, or postback. The separate diagnostics/internal listener is not implicitly trusted.

Evidence:

- `services/web/test/unit/src/GitBridge/SnapshotUrlValidation.test.mjs`: 7 tests covering valid internal/public URLs, base paths, unchanged files, wrong origins, wrong projects/keys, traversal, and the diagnostics listener.
- `tests/e2e/specs/git-push-roundtrip.test.e2e.ts`: the normal clone → commit → push → fetch → fresh-clone journey passes with validation enabled, and a hostile loopback URL is rejected with 400.

### 2. Hook-mode repository purge race

Every proc-receive hook constructed a bridge whose constructor purged the shared repository root. This could delete or rewrite active project directories and also treated `bridge.sqlite` as a directory to delete.

Changes:

- `BridgeFromConfigForHook` suppresses constructor purge in hook mode while preserving normal server startup behavior.
- `FSGitRepoStore.PurgeNonexistentProjects` only purges project directories; SQLite and other files are never passed to recursive directory deletion.
- Added regression coverage in `go/services/gitbridge/bridge/hook_test.go` and `go/services/gitbridge/repo`.

### 3. Git protocol response lifecycle race

`ReceivePackHandler.Handle` and `UploadPackHandler.Handle` called `cmd.Wait()` before draining `StdoutPipe`. Go can close that pipe while the response copy is active, producing intermittent `file already closed`, early EOF, and sideband disconnects.

Both handlers now assign `cmd.Stdin` and `cmd.Stdout` directly and let `os/exec`/`Cmd.Wait` synchronize the copies. The previous manual pipe/goroutine lifecycle was removed.

Evidence:

- `go test -count=100 -run '^TestReceiveOKPush$' ./go/services/gitbridge/gitproto` passes 100/100.
- Full `go test -count=1 -p=1 ./...` passes.
- Race-enabled git-bridge bridge/repo/gitproto tests pass.
- The rebuilt disposable bridge passes the real Playwright push round trip.

### 4. Credential disclosure in logs

Snapshot URLs contain postback keys and short-lived history JWTs. Several debug/error paths logged those URLs in full.

Added `services/web/app/src/infrastructure/UrlRedaction.mjs`, a settings-free helper that removes userinfo, query strings, and hashes. Applied it to:

- git-bridge snapshot and postback logs;
- `FileWriter` URL errors;
- workbench web-fetch errors;
- GeoIP lookup URLs;
- GitHub/GitLab/Gitea server registration and PAT-check logs.

The actual request URLs are unchanged; only log values are redacted. `UrlHelper` re-exports the helper, and `UrlHelper.test.mjs` covers credential/query/hash removal and invalid input.

### 5. Upgrade/test reconciliation found during the audit

The audit also completed the remaining half-updated test/source integration needed to exercise the above paths:

- editor-core TypeScript/Vitest migration and a Zod 4.6-compatible origin error wrapper;
- split-test `.mts` migration, prerequisite/manager tests, Mongo test helpers and project-reference collections;
- metrics/prom-client bootstrap and the `includeReferer` middleware delta;
- upload test mocks for `notifyProjectStructureChanged`, conversion cookie handling, and `FeaturesUpdater` institution methods;
- navbar `account` key, password-reset hydration attributes, migration adapter Vitest harness, and the autocomplete Cypress delta;
- coherent 6.4.1 SCSS theme/import/palette layer and the required pattern asset.

## Verification evidence

- Web security/authorization/path/upload/deletion/token suites: **24 files, 860 tests passed**.
- SplitTests: **8 files, 143 tests passed**.
- Related Beta/Project/Subscription/Compile/Mongo suites: **6 files, 479 tests passed**.
- Editor-core: **61 files, 1,163 tests passed**, plus typecheck, lint, and direct fuzz targets.
- Snapshot URL validation: **7 tests passed**; URL/redaction-related focused runs also pass.
- Go: full serial suite, `go vet ./...`, and race-enabled affected packages pass.
- Playwright: git push round trip **1/1**, git-bridge edge exposure **5/5**, token-api **1/1**, federation edge **4/4**.
- Production webpack/Sass compilation succeeds with **3 existing warnings** (Typstyle WASM/asset-size warnings).
- Source-only Gitleaks scans of `services/web/app`, `services/web/modules`, `go`, `libraries`, `cmd`, `tools`, and `server-ce` report no leaks.
- `yarn install --immutable --mode=skip-build`, ESLint/typecheck ratchets, targeted ESLint, and `git diff --check` pass.

## Residual risks and owner decisions

- **Exact 50 MiB upload boundary:** the application/Multer accepts exactly 50 MiB and rejects 50 MiB + 1 byte, but nginx `client_max_body_size 50m` rejects multipart requests before Multer because multipart overhead counts toward the request body. Changing nginx/proxy limits requires an owner configuration decision; it was not changed.
- **Stale alert guard spec:** `tests/e2e/specs/internal-security-guards.test.e2e.ts` expects `/internal/alerts`, but that route is not registered in the current source or the 6.4.1 snapshot. The observed response is the existing CSRF 403, not a newly introduced endpoint failure. No unrelated endpoint was added.
- **Dependency advisories:** `yarn npm audit --recursive --json` reports numerous advisories/deprecations, including MongoDB driver versions, `tar` (used by build tooling rather than the fork's `yauzl` project ZIP reader), Vite/Vitest development tooling, OpenTelemetry packages, and other transitive dependencies. These were documented rather than blindly upgraded; any remediation requires a separate compatibility and deployment review.
- **Generated-file secret scan:** the full Gitleaks run reports five false positives in pre-existing ignored generated JS bundles (translation text/minified code). Those user files were left untouched; source-only scans are clean.
- **Existing harness debt:** broad frontend typecheck/Cypress setup issues and unrelated environment failures were not represented as resolved. No broad-suite or full-frontend-typecheck cleanliness is claimed.
- The pre-existing loopback flake was confirmed against a clean `HEAD` worktree before the lifecycle fix; the fix is covered by the 100-run stress test and race-enabled tests rather than by suppressing or rewriting the test.

## Approval state

All changes are local, uncommitted working-tree changes. No commit, push, deployment, production data modification, production configuration modification, or registry publication was performed.
