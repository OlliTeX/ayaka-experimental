# Test runners in `services/web`

Which runner executes which tests, and how to run them. (Getting this wrong
produces cryptic errors — e.g. running a vitest test with `node --test` fails
with `Cannot read properties of undefined (reading 'config')` from
`@vitest/runner`.)

## Unit tests → vitest

- **Pattern:** `modules/*/test/unit/**/*.test.mjs` and
  `test/unit/src/**/*.test.mjs` (plus `*.sequential.test.mjs` for the
  non-parallel project). See `vitest.config.js`.
- **Run all:** `yarn test:unit` (or `yarn test:unit:parallel`).
- **Run one:** `yarn vitest run <path/to/file.test.mjs>`.
- **Path aliases** (`@/`, `@shared/`, `@modules/`, `@wf/`, `@ol-types/`, …)
  are resolved by `vitest.config.js` `resolve.alias`, mirroring
  `tsconfig.json` `paths` (webpack resolves the same aliases via
  `resolve.tsconfig`). If you add a new tsconfig path alias, add the matching
  `resolve.alias` entry or tests importing it will fail with
  `Cannot find package`.
- **DOM-dependent tests** (use `localStorage` / `document`) need a jsdom
  environment. Add a first-line docblock to the test file:
  `// @vitest-environment jsdom` (jsdom 27 is available). Without it the test
  fails with `localStorage is not defined` / `document is not defined`.
- **Tests that import app infrastructure which connects to Mongo at import
  time** (e.g. anything reaching `app/src/infrastructure/Mongoose.mjs` via
  User/ProjectGetter/LlmBridge) must `vi.mock` that import chain, or they fail
  with `ECONNREFUSED 127.0.0.1:27017` / `Test timed out`. The
  `reference-manager-flags.test.mjs` mocks `UserGetter`, `UserFeatures`, and
  `LlmBridge` for this reason.

### Known gap: `.test.tsx` unit tests do not run

`modules/mendeley/test/unit/src/mendeley-modal.test.tsx` is a unit test whose
name does **not** match the vitest `include` glob (`*.test.mjs`), so it is
silently skipped. It also needs a JSX-transform setup (its JSX compiles to
`React.createElement` and fails with `React is not defined` even when forced).
To enable it: add `**/*.test.tsx` to the `include` patterns in
`vitest.config.js` **and** configure the esbuild JSX transform / React import
so the JSX resolves. Tracked as tech debt.

## Acceptance tests → mocha

- **Run:** `yarn test:acceptance:app` (uses `bin/test_acceptance_run_dir`,
  mocha, `test/acceptance/bootstrap.js`). These boot the real app against
  mongo/redis and are exercised by the e2e toolkit, not by `yarn test:unit`.

## E2E (Cypress) → server-ce/test/toolkit

See `server-ce/test/README.md`. Run with `make test SUITE=<name> INSTANCE=1`.

## Lint / type ratchets

- `yarn lint:ratchet` — eslint findings must not grow vs `.eslint-baseline.json`
  (`yarn lint:ratchet:update` to refresh after reducing debt).
- `yarn typecheck:ratchet` — backend `tsc` errors must not grow vs
  `.typecheck-baseline.json`.
- Both are enforced by `.github/workflows/code-quality.yml`.
