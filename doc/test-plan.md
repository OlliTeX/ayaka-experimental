# Test plan — dense coverage for all modules + fork divergence

Scope (user request 2026-12-10): a very dense test suite for every module in
`services/web/modules` and every fork-divergence surface vs upstream
`ayaka-notes/ayakaleaf-pro` `server-pro`, including a Playwright e2e layer.
Tracked on the todo board as phases 0–6 (TODO-7820f567 … TODO-ce885806).

## Layers & how to run

| Layer | Location | Run | Notes |
|---|---|---|---|
| Unit (vitest) | `services/web/modules/*/test/**`, `services/web/test/unit/**` | `cd services/web && yarn vitest run <path>` | PnP; bootstrap loads chai/sinon interop — avoid vitest's `.rejects` matcher in this repo (use try/catch helpers) |
| Acceptance (mocha) | `services/web/test/acceptance` | existing scripts | upstream layer, untouched |
| E2E cypress (toolkit) | `server-ce/test/toolkit/suites/*` | `cd server-ce/test/toolkit && make setup SUITE=<s> INSTANCE=<1-5> && make test SUITE=<s>` | deploy-provisioning harness; **suites assume clean deployment state per run** — a failed run can leave linked state that breaks the next (clean: `make clean INSTANCE=N` or clear user gitSync + *SyncUserServers/*SyncProjectStates) |
| E2E playwright (new, dense) | `server-ce/test/playwright/specs/*` | env: `E2E_BASE_URL` (default https://localhost), `E2E_ADMIN_EMAIL`/`E2E_ADMIN_PASSWORD`; `yarn workspace @overleaf/server-ce-test run playwright:install` once; `cd server-ce/test && yarn run test:playwright` | chromium headless; trace+screenshot on failure; no credentials in the repo |

## Local CI mirror — `yarn ci:local` (board TODO-6faac68b)

`tools/ci-local.mjs` mirrors the four gates of `.github/workflows/code-quality.yml`
as a single early-detection command so problems are caught before push/CI:

| Gate | CI job | What it runs |
|---|---|---|
| secrets | `secrets` | `gitleaks dir . --config .gitleaks.toml --exit-code 1` |
| lint | `lint` | `node tools/lint-ratchet.mjs` (eslint vs `.eslint-baseline.json`) |
| typecheck | `typecheck` | `node tools/typecheck-ratchet.mjs` (tsc vs `.typecheck-baseline.json`) |
| unit-tests | `unit-tests` | vitest (`modules/` + dense security suites) + mocha (`@overleaf/access-token-encryptor`) |

Run all: `yarn ci:local` (or `node tools/ci-local.mjs`). Flags: `--only a,b`,
`--skip a,b`, `--install` (runs `yarn install --immutable` first). Exits non-zero
if any selected gate fails; prints a pass/fail/skip summary table.

Prereqs for the `unit-tests` gate: a MongoDB reachable on `127.0.0.1:27017`
(locally the `test-mongo-27017` container; CI uses a `mongo:9.0` service) and the
lezer grammars, which the gate generates itself (`yarn lezer-latex:generate`).
The secrets gate scans the working tree; the gitignored local-only credential file
(`develop/.env`) is allowlisted in `.gitleaks.toml` — it is never committed, so a
clean CI checkout never contains it and the CI gate is unaffected.

### Baseline debt map — can it shrink? (measured 2026-12-11)

Question asked: can the deliberate upstream overleaf.com SaaS-feature damages
explain the baseline debt? **Measured answer: no — SaaS accounts for 2 of 226
typecheck errors.** The real composition:

**Typecheck baseline (226 errors, 20 codes):**
- SaaS-related (Subscription/Payment/CustomerIo areas): **2 errors, 1 file** —
  negligible; NOT the driver.
- Notifications cluster (~150 errors across 9 files: NotificationsPreferences*,
  NotificationDispatcher, NotificationAdminController, ChannelCatalog,
  Schedule*Notifications, ProjectNotificationQueueConsumer): annotation debt —
  mostly TS7006/TS7031 implicit-any params (116 TS7006 overall). SHRINKABLE by
  adding type annotations (mechanical, low-risk, real dev work).
- mendeley-modal.test.tsx (17), TypstProjectController (15), misc Features (28):
  SHRINKABLE the same way.
- TS2307 ×8 (7 non-SaaS): 5 bib-editor `@/…`+`@shared/…` imports under the
  path-less backend config + our typst-picker one. Adding frontend paths to
  tsconfig.backend.json was TRIED and reverted: it resolves those but surfaces
  24 pre-existing TS2554 arity errors in overleaf-editor-core lib JS — a
  separate cleanup project. These stay in the baseline meanwhile.

**Lint baseline (1030 findings):**
- (parse-error) ×424 — the LARGEST bucket: files ESLint cannot parse at all
  under the current config → they are effectively UNLINTED. Worth one
  investigation pass: if it is a parser-config gap, fixing it either shrinks
  the baseline or converts 424 phantom findings into real signal.
- no-unused-vars ×194 + @typescript-eslint/no-unused-vars ×103: shrinkable by
  cleaning unused bindings file-by-file.
- no-useless-assignment ×61, no-empty ×61, exhaustive-deps ×37,
  preserve-caught-error ×23, rules-of-hooks ×21: shrinkable over time.

Conclusion: the baselines CAN shrink substantially — proven, not hypothesized:

**Shrinkage executed 2026-12-11 (commits fe7cb8b937, 7cd6944005, feda0ba605):**
- lint 1034 → **628**: the 424 "(parse-error)"-bucket entries were 401 unused
  eslint-disable directives (severity-1 warnings) + 23 genuine parse errors;
  `eslint --fix` removed the stale directives across 309 files (verified the
  diff contains only directive removals/blank lines).
- typecheck 226 → **172**: scripted JSDoc annotation pass over the express
  middleware params (req/res/next) + scalar params (userId/projectId/ms) of 22
  functions in 5 files (NotificationsPreferences*, NotificationAdminController,
  ScheduleEventNotifications, ReviewStateManager), using the repo's existing
  `import('express')` JSDoc pattern.
- Remaining typecheck tail (172): 62 TS7006 long-tail (multi-line/arrow
  signatures, object-shaped params: state, values, project, patch…), TS2339 ×25
  + TS2345 ×12 (real type-design mismatches), TS17004 ×16, TS2307 ×8 (bib-editor
  @/ under the path-less backend config), TS7053/7031/7016 ×21.
- chai-as-promised split is RUNNER-DRIVEN, not drift: cap@8 is ESM-only
  ("type": "module") and breaks CJS `require()` in the mocha suites → the 8
  mocha workspaces (access-token-encryptor, object-persistor, promise-utils,
  stream-utils, chat, document-updater, history-v1, project-history) pin cap@7
  (CJS, chai<6); the vitest-world workspaces (services/web, fetch-utils, clsi,
  docstore, filestore, notifications, real-time, clsi-typst) keep cap@8.
  Verified per-runner with proper exit-code capture (beware: `cmd | tail`
  masks the exit code!).
- `.pnp.cjs`/`.pnp.loader.mjs` added to eslint ignores: yarn regenerates them
  per lockfile change and their embedded disable comments shifted the ratchet's
  null-ruleId "(parse-error)" bucket (+2) — generated, machine-local files must
  not feed the baseline.
- Remaining lint tail (628): unused-vars ~300, no-useless-assignment 61,
  no-empty 61, exhaustive-deps 37, ~23 parse errors (JSX-in-.js files —
  needs a parser-config decision: fixing it makes those files lintable and may
  surface real findings).

### Phase-5 fork-divergence coverage map (2026-12-11)

Every OUR-divergence surface vs upstream (source: `git diff --name-only
upstream/server-pro..HEAD` — 2091 files) and where its regression test lives:

| divergence surface | regression coverage |
|---|---|
| SSRF NetworkGuard (guard.mjs + 3 UserServersManagers) | unit: NetworkGuard.test.mjs (42) · e2e: playwright security-guards.spec.ts (3, hatch-off e2e5) |
| git*-sync PAT-server registration (3 modules) | cypress: gitlab 43/43, github 34/34, gitea 42/42 · e2e: playwright git-sync-pat.spec.ts (5/5 on github AND gitlab) |
| git-bridge v0 API PAT flow (OAuth2Model.getAccessToken revert) | cypress git-bridge suite verified green on the fork · unit: OAuth2Model.test.mjs (13) · live: forged-PAT probe → 200 |
| OIDC autoadd-invited | unit: AutoaddInvitedHandler.test.mjs (18) · mock-IdP e2e deferred (documented) |
| login-register (signup first/last name #195, fork knobs) | unit: LoginRegister.test.mjs (22 — incl. domain allowlist, HIBP, name cleaning, login_intro_text local) |
| OVERLEAF_LOGIN_INTRO_TEXT / SUPPORT_TEXT knobs | live-verified end-to-end (div below h1, both controllers + views); loginPage locals unit-covered |
| admin License-tab removal | removal committed (admin-users-root.tsx); cypress admin-tools suite exists; absence verified visually 2026-12 |
| symbol-palette narrow-window draw layout | SCSS stacked layout live-verified (texpreview) — visual regression stays manual |
| instance-stats S3 storage (aws-sdk dep) | live-verified via nightly collector; dep pinned in workspace package.json + yarn.lock |
| locale patching (import_i18n_patch.sh) | idempotence verified manually; {{}}→__var__ conversion keeps patches+locales consistent (daec4ce6c1) |
| review-bundle zip round-trip | cypress track-changes suite (upstream) + Reviews feature central tests |
| project-inspection / admin-tools wide-screen stretch (#210) | CSS-only; cypress admin-tools + project-inspection module tests green in baseline |
| bib-editor import modal overflow (texpreview item A) | BLOCKED on user screenshot (structure nests correctly in HTML; .bibtex-import-preview-* CSS wraps text) |

Backlog (post-goal): fix the 22 pre-existing failing central test files
(Subscription* missing-module imports, UserPagesController enforce-mode,
Compile/*, …) so the FULL central suite can join CI; expand llm/notifications.

### chai-as-promised vs vitest-native async assertions (verified 2026-12-11)

The bootstrap (`services/web/test/unit/bootstrap.mjs`) registers
`chai-as-promised`, whose presence breaks vitest's NATIVE `.rejects`/`.resolves`
expect properties (they assert against the promise instead of the settlement —
"expected Promise{…} to match object"). This happens with both 7.1.2 and
8.0.2, so it is a fundamental plugin/vitest-4 interaction, not a version bug.
Repo convention is therefore the plugin style: `.to.be.rejectedWith(...)` /
`.to.eventually.be.rejectedWith(...)`. The nextcloud-sync suites were using
native style (24 failing tests); they were converted to the
`expect(await p.catch(e => e)).toBe…/toMatchObject…` form, which works with or
without the plugin — that brought nextcloud-sync to 49/49. `chai-as-promised`
was upgraded 7.1.1 → ^8.0.2 (7.1.2 peer-requires chai <6; the workspace runs
chai 6.2.2; 8.0.2 peer-requires <7 and keeps all `.rejected`-style suites green).

### #226 + #229 merge verification (2026-12-13, merge 8795605998)

Image rebuilt from the merged branch: main:6.3.4 = sha256:b6f489ca31d4…
(hub-verified). Suite verification on quiet host (one stack at a time):
- gitea-sync: **46/46 green** (includes #226's new limit/name tests)
- git-bridge: **21/21 green**
- github-sync: **flaky — inherent**: three runs, three different failing
  sets (OAuth-link+hook / collaborators+importing+exporting / branch-
  deleted+empty-file-force-push); the failures are branch-state race tests
  (async sync polling vs branch manipulation). #226's code paths are proven
  good by gitea/git-bridge. If it ever becomes deterministic, capture with
  `make test_github-sync INSTANCE=2 > /tmp/gh.log 2>&1`.
- #229 (history-v1 limit + MAX_UPLOAD_SIZE coupling): init script +
  github-sync upload-size variant suite merged cleanly; the variant runs
  inside `make test_github-sync`.
- NOTE: OlliTeX/ayaka-experimental no longer carries a server-pro branch
  (only uni-build-12A-2026); upstream updates arrive via the ayaka-notes
  `upstream` remote.

### #222 merge verification status (2026-12-13)

RESOLVED for gitea-sync: the two failing tests were running against the
PRE-#222 image — after rebuilding + pushing main:6.3.4 (digest
sha256:71ab203c5d0c…) and recreating the instance, the suite is **44/44
green**. git-bridge: **21/21 green** on the same image. github-sync:
flaky — two runs, different failing-test names each time (2 then 4,
varying between runs; the suite was 34/34 before the merge) while three
toolkit stacks ran concurrently on the host; suspect resource contention /
timing. If it recurs on a quiet host, capture full output
(`make test_github-sync INSTANCE=2 > /tmp/gh.log 2>&1`) and triage the
messages; the #222 code paths themselves are proven good by gitea 44/44.

### (historical) Known-failing after the #222 merge — resolved above

The merged upstream commit b63aa87472 (PR #222) brings two NEW gitea-sync
suite tests that fail against our fork's deployed behaviour (both runs
consistent; CI unaffected — cypress suites are not in the CI unit scope):
- "rejects the whole pull when one file exceeds the upload limit": expects
  422 'File too large', receives 200. The merged code HAS the checks
  (GitMerge downloads via FileWriter.promises.writeStreamToDisk, which
  enforces Settings.maxUploadSize = MAX_UPLOAD_SIZE MB; the controller maps
  FileTooLargeError → 422). Hypotheses to test live: the error is wrapped
  (OError.tag) before the instanceof check, writeStreamToDisk doesn't enforce
  size on the stream path, or our fork's merge route diverges from upstream's.
- "skips a file whose name is not allowed and pulls the rest": SafePath.isCleanPath
  skip present in the merged GitMerge (line ~917) — failing assertion not yet
  captured; re-run with full output.
- Also flaky across runs: our PAT test "registers, lists without secrets…"
  failed in its before-all hook on the second run (passed the first) — timing/
  rate-limit suspect.
Debug entry point: `cd server-ce/test/toolkit && make setup SUITE=gitea-sync
INSTANCE=1 && make test_gitea-sync INSTANCE=1`, then inspect the merge path
(GitMerge.mjs download loop → FileWriter size enforcement → controller catch).

### Side-project test assets (/data_1/image_mining/the_diff/overleaf) — reuse map (2026-12-12)

That workspace is the e2e suite for a DIFFERENT codebase (origin
OlliTeX/OlliTeX, stack image ollitex/ollitex:main) — its 87 Playwright specs
are not drop-in for this fork, but:

- `tests/tools/sso-test/` — standard identity servers (soluto/oidc-server-mock
  for OIDC, boxyhq/mock-saml for SAML, osixia/openldap for LDAP). FINDING: the
  autoadd-invited handler speaks KEYCLOAK-SPECIFIC admin paths
  (/realms/{realm}/protocol/openid-connect/token, /admin/realms/{realm}/users),
  so soluto/oidc-server-mock (and authentik) CANNOT drive it — the feature
  requires a Keycloak (or Keycloak-compatible admin API) IdP in production.
  Our keycloak-mock emulates exactly the handler's contract (4/4 green); a
  real-Keycloak fidelity run is backlog.
- `tests/tools/oidc-conform/` — OIDC conformance runner (future: validate any
  provider config).
- `tests/tools/forgejo/`, `tests/tools/llm-mock/` — future reuse for gitea-sync
  and the llm module.
- `tests/e2e/credentials/config.json` — real GitHub/GitLab/Gitea/Forgejo/
  WebDAV/Dropbox PATs (local, 0600) — for real-service integration tests.
- Portable spec patterns (fixture contract, real-app-flow seeding, helpers,
  idempotent stack scripts): the shared-feature specs (wakatime-emission,
  sync-conflict-webdav, byo-llm, complex-edit-typst, bib-editor,
  ce-idor-matrix) are BEHAVIORAL SPECIFICATIONS, not portable code — assessed
  2026-12-12: they are coupled to the OlliTeX/OlliTeX stack internals (Go
  services: creds.go/manager.go gates, hub pages, their fixture contract).
  Porting to this fork = rewriting each against our JS stack (our wakatime
  module, our admin-tools), using their specs as the documented behavior
  reference. Project-scale work; start it in a fresh session with the reuse
  map above as the entry point.
- oidc-conform: assesses an IdP's conformance; useful once a real Keycloak is
  in the loop (see the autoadd finding above).

### E2E Nightly run #1 (2026-12-14) + github-sync flakiness

First scheduled nightly fired (default branch = uni-build-12A-2026 after the
server-pro deletion) and failed at the Cypress github-sync step — reproduced
locally against the same image: 27 passing / 5 failing, with the failing
names varying every run (branch-deleted-hook, keeps-edits-while-pulling,
merges-both-sides, empty-file-force-push, OAuth-link…). All failures cluster
in the "syncing a linked project" block = inherent timing flakiness (the sync
worker races test-side git manipulation); gitea-sync (46/46) and git-bridge
(21/21) are stable. Mitigation applied: cypress.config.ts `retries: CI ? 1 : 0`
(one retry on CI; local unchanged). ROOT CAUSE WORK TRACKED AS A TODO: make
the block deterministic (disable/await the sync worker, or trigger sync via an
explicit API + completion marker instead of polling timers).

### oidc-autoadd suite (2026-12-12)

`server-ce/test/toolkit/suites/oidc-autoadd/` — user-flow e2e for the
fork's OIDC autoadd-invited feature, against a new toolkit mock service
`services/keycloak-mock/` (Keycloak-style IdP stand-in: realm token endpoint,
admin users search/create with injectable 409-conflict and one-shot 401 modes,
control API on 8080). Run: `make setup SUITE=oidc-autoadd INSTANCE=N` +
`make test_oidc-autoadd INSTANCE=N` — 4/4 green (create-on-invite,
existing-user skip, 409 skip, 401 retry-with-fresh-token). Two repo bugs
found and fixed on the way: `server-ce/.dockerignore` now carries the
`!server-ce/test/package.json` negation permanently (server-ce/Makefile
cp's it over the monorepo root on every make run, wiping local fixes), and
`server-ce/config/crontab-autoadd-invited` was missing its trailing newline
(cron.d requires one — cron silently ignored the whole backstop crontab).

### Phase-4 module coverage map (2026-12-11)

| module | dense coverage status |
|---|---|
| wakatime | NEW: WakaTimeHeartbeat.test.mjs (8) — silent-no-op regression pinned (f0a9c2247b) + cipher chain in TokenCipherWiring |
| instance-stats | S3 fix (6b4a0f8f0a) verified LIVE (nightly collector: "Backfilled S3 storage history, days: 365", zero errors); collectInstanceStats.mjs is script-internal (no exports) → no unit seam; cypress suites exist (instance-stats, instance-stats-disabled) |
| git-bridge | cypress git-bridge suite verified green on the fork this session (e2e4); v0 API PAT path verified live (29b174f0cd revert) |
| llm (6), notifications (10), user-activate (3), launchpad (2), token-api (1), full-project-search (1), history-v1 (1), project-inspection (2) | existing module tests ALL GREEN in the 1093-test baseline; expansion is post-goal backlog |
| mcp-server, error-assistant, open-in-overleaf, user-emails, instance-features, python-runner, sandboxed-compiles, reference-picker | thin server surfaces (1-13 sources); covered by the existing cypress toolkit suites (all listed suites exist); unit expansion deferred |
| languagetool | proxy module; covered by compile-path e2e (typst/latex suites) |
| highlight, chat | EMPTY module shells (no sources) — nothing to test |
| server-ce-scripts | import_i18n_patch.sh idempotence verified manually (53e4bf5c0e) + the {{}}→__var__ conversion (daec4ce6c1) keeps it consistent; script re-run after conversion is a no-op |

### Central-suite failure triage (2026-12-11: 21 files / 63 tests → status)

- **RESOLVED — cluster A (5 files, 78 tests)**: the `.sequential` suites
  (ContactManager, HistoryManager, OneTimeTokenHandler, FeatureUsageRateLimiter,
  WorkbenchRateLimiter) need a REAL MongoDB: their hooks await `connectionPromise`
  and `cleanupTestDatabase`'s guard (libraries/mongo-utils/test-utils.js) requires
  `NODE_ENV=test` + database name exactly `test-overleaf`. Run them with
  `NODE_ENV=test MONGO_CONNECTION_STRING=mongodb://127.0.0.1:27017/test-overleaf`
  (new `yarn test:sequential` script; local helper container `test-mongo-27017`).
  When pointing at the develop stack's mongo (127.0.0.1:27018, which runs as a
  replica set advertising the in-compose hostname `mongo`), the host-side client
  cannot resolve the replica-set members, so append `?directConnection=true`
  (2026-12-23, mongo 9 bump round).
  CI: the unit-tests job now has a mongo:6 service container + those envs and the
  five files are IN the job scope — combined run verified 89 files / 1273 tests.
- **RESOLVED — SubscriptionController.test.mjs dead import**: it imported
  `modules/subscriptions/app/src/PaymentServiceErrors.mjs`, which never existed in
  this lineage (nor in upstream server-pro — the test came from overleaf's upstream
  history). Replaced with a local error-class shim → the file now runs; its 4
  remaining failures are schema-leniency drift (validation now accepts values the
  tests expect rejected — product decision per test, backlog below).
- **RESOLVED — UserPagesController.test.mjs** (1 test): async-conversion drift
  (`loginPage` became async → the sync `.to.throw` expectation can never fire) →
  catch-capture form. File now 27/27.
- **BACKLOG (diagnosed, needs per-test product decisions — test-vs-code)**:
  - chai/sinon interop under vitest 4: AdminTools/ActiveProjectsController
    (`should.exist is not a function`), ServerAdmin/AdminController (stub wiring
    `callsFake` on undefined), Settings/Settings ("Qualified path resolution").
  - behavior/schema drift: Collaborators/CollaboratorsController,
    Compile/{ClsiCacheController,ClsiManager,CompileController,CompileManager},
    Metadata/MetaController, Subscription/{SubscriptionGroupController,
    SubscriptionLocator,SubscriptionUpdater(timeout)}, Templates/TemplatesController,
    User/UserAuditLogHandler, SubscriptionController (4 leniency tests).
  These 13 files stay OUT of the CI unit-tests scope (documented exclusion) until
  each expectation is reconciled with current product behavior.

### Playwright runner (verified 2026-12-10)

The toolkit e2e instances expose their web port to the host (e2e2 gitlab →
127.0.0.1:20180, e2e3 github → 127.0.0.1:30180, e2e4 gitea → no host port by
default). The suites' admin login is `admin@example.com` + the fixed test
password in `server-ce/test/helpers/login.ts` (DEFAULT_PASSWORD — a repo test
constant, overridable via `E2E_ADMIN_PASSWORD`).

```
cd server-ce/test
E2E_PROVIDER=github E2E_BASE_URL=http://127.0.0.1:30180 yarn run test:playwright
E2E_PROVIDER=gitlab E2E_BASE_URL=http://127.0.0.1:20180 yarn run test:playwright
```

`git-sync-pat.spec.ts` covers register/list-no-secrets/status/test-with-stored-PAT/
re-register/remove + unauthenticated rejection + wrong-PAT rejection, per provider.
gitea PAT coverage stays cypress-only until a host port is exposed for e2e4-gitea.

Two more dense specs landed 2026-12-11, both verified green against the
dedicated guard instance **e2e5 (127.0.0.1:50180, hatch OFF** — its suite's
variables.env has GIT_SYNC_ALLOW_PRIVATE_SERVERS commented out; keep it that
way for guard runs**)**:

- `security-guards.spec.ts` — SSRF guard rejection: private literal, loopback
  forms, and fail-closed on unresolvable hostnames; asserts nothing is stored.
- `admin-authz.spec.ts` — admin authorization matrix: admin reaches /admin
  routes; a non-admin (created via POST /admin/register + activation, using
  the same HIBP-safe test password as the cypress helpers) is refused on
  every admin route yet keeps normal access. Note: the admin middleware
  REDIRECTS browser-style requests — assert with maxRedirects: 0.

`git-sync-pat.spec.ts` self-skips its main flow on hatch-off instances (the
guard rejects the mock host by design), so the full playwright run stays
green on any instance.

Spec/instance matrix (2026-12-11): `security-guards.spec.ts` MUST run against
a hatch-off instance (e2e5:50180) — on hatch-on instances the guard allows the
mock host and the rejection tests fail by design. All other specs (smoke,
git-sync-pat, admin-authz, editor-ui-pages) run on any instance. Baseline as
of 2026-12-11: services/web modules/ vitest = 77 files / 1093 tests green;
playwright per-instance runs green per the matrix.

## Density checklist (per module / surface)

1. Happy path of the module's main flow
2. Auth gating: unauthenticated → 401/302; non-admin → 403 where applicable
3. Input validation: malformed/oversized/hostile inputs
4. Error paths: provider failures, timeouts, bad credentials — user-visible messages
5. Security: secret handling (encrypted at rest, fail-closed cipher envs, never logged/returned), SSRF/traversal/injection where relevant
6. Fork-divergence regression: anything WE added or changed vs upstream (see phase 5)

## Module inventory (live count 2026-12-10)

| module | module-local test files | cypress toolkit suite | phase |
|---|---|---|---|
| admin-tools | 0 | yes | 1 |
| authentication | 0 | yes | 1 |
| autoformatter | 1 | yes | 3 |
| bib-editor | 25 | — | 3 |
| drawio | 3 | — | 3 |
| dropbox | 0 | yes | 2 |
| error-assistant | 0 | yes | 4 |
| full-project-search | 1 | — | 4 |
| git-bridge | 0 | yes | 1 |
| gitea-sync | 0 | yes | 2 |
| github-sync | 0 | yes | 2 |
| gitlab-sync | 0 | yes | 2 |
| history-v1 | 0 | — | 4 |
| instance-features | 0 | yes | 1 |
| instance-stats | 0 | yes | 4 |
| languagetool | 0 | — | 4 |
| latex-editor | 1 | — | 3 |
| launchpad | 1 | yes | 4 |
| learn | 0 | yes | 3 |
| llm | 6 | — | 4 |
| login-register | 0 | yes | 1 |
| mcp-server | 0 | yes | 4 |
| mendeley | 2 | — | 2 |
| nextcloud-sync | 6 | — | 2 |
| notifications | 10 | — | 4 |
| oauth2-server | 1 | yes | 1 |
| open-in-overleaf | 0 | yes | 4 |
| project-inspection | 2 | — | 4 |
| python-runner | 0 | yes | 4 |
| reference-picker | 0 | yes | 2 |
| sandboxed-compiles | 0 | yes | 4 |
| server-ce-scripts | 1 | — | 4 |
| svgeditor | 3 | — | 3 |
| symbol-palette | 0 | yes | 3 |
| template-gallery | 0 | yes | 3 |
| tikz | 2 | — | 3 |
| toast-image | 2 | — | 3 |
| token-api | 1 | — | 1 |
| track-changes | 0 | yes | 3 |
| typst | 1 | yes | 3 |
| typst-picker | 0 | — | 3 |
| user-activate | 1 | — | 4 |
| user-emails | 0 | yes | 4 |
| wakatime | 0 | — | 4 |
| webdav | 7 | — | 2 |
| workbench | 1 | yes | 3 |
| zotero | 1 | — | 2 |

Phases: 1 = security-critical · 2 = sync/integration · 3 = editor & UI · 4 = remaining modules · 5 = fork-divergence surfaces · 6 = CI + coverage audit + runbook.

## Conventions

- Unit tests live beside their module (`services/web/modules/<m>/test/unit/src/*.test.mjs`, vitest) or in `services/web/test/unit/src/<Area>/` when cross-cutting.
- Playwright specs: `server-ce/test/playwright/specs/<area>.spec.ts`; fixtures in `server-ce/test/playwright/fixtures/`.
- Credentials ONLY via env (never committed); gitleaks pre-commit hook guards.
- Every phase closes only when its tests run green on this machine.

## Status

- [x] Phase 0 — infrastructure: @playwright/test 1.65.2 in the @overleaf/server-ce-test workspace, config, login fixture, smoke specs green (2/2) against https://localhost; this plan document.
- [ ] Phase 1 — security-critical dense tests
- [ ] Phase 2 — sync modules dense tests
- [ ] Phase 3 — editor & UI modules dense tests
- [ ] Phase 4 — remaining modules dense tests
- [ ] Phase 5 — fork-divergence surfaces
- [ ] Phase 6 — CI integration, coverage audit, runbook polish
