# Ayakaleaf agent rules

These standing rules apply to upstream upgrades, feature work, and verification in this fork.

## Fork and upstream updates

- Preserve fork-specific behavior. Use three-way comparison and explicit fork deltas; do not blindly cherry-pick upstream or replace mixed fork files wholesale.
- For the 6.3.4 → 6.4.1 audit, use `/data_1/uni_build/diff_6.3.1--6.4.1/old/overleaf` as 6.3.4 and `/data_1/uni_build/diff_6.3.1--6.4.1/new/overleaf` as 6.4.1. The directory label is not the version range.
- Keep generated bundles and generated test harnesses out of source changes. Preserve the translation seed-union mechanism and fork-only keys; regenerate derived translations rather than hand-merging them.

## SaaS and premium functionality

- Do not enable premium/SaaS functionality wholesale.
- Convert functionality only when there is sufficient information and the conversion improves the free community version's functionality, stability, or security. Features that do not improve the free community version remain unchanged.
- Billing and SaaS/premium advertising are excluded from conversion. Writefull AI generator conversion is not viable; preserve LanguageTool and BYO-key AI support.
- A conversion requires an explicitly approved scope, coherent dependencies, and real end-to-end verification. Do not leave visible-but-dormant premium paths.

## Compile and local development

- Do not enable local compilation. Keep compiles sandboxed and preserve sandbox-only defaults and configuration-driven runner selection.
- Do not replace the sandbox runner with a local runner or weaken network, filesystem, resource, or project-isolation boundaries.

## Storybook

- Storybook is out of scope for updates. Do not add or modify stories, and do not use Storybook as a substitute for the required tests.

## Verification and approvals

- Every fix or feature needs focused automated tests. New upstream functions and user-facing journeys need applicable e2e coverage and live verification.
- Keep eslint and typecheck ratchets at 0/0. Do not hide findings, re-baseline failures, or claim broad-suite/typecheck cleanliness without evidence.
- Run web tests from `services/web`; use `REQ_VALIDATION_MODE=enforce` for backend collaborator suites and the documented sandbox directories for CLSI tests.
- Commit and push only verified work with owner approval. Do not deploy, publish, rewrite history, or change production data/configuration without separate approval.
