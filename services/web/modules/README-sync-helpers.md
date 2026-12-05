# Sync-module helper topology

Investigated 2026-12-05 (review-fix loop, item "extract duplicated sync
helpers"). The honest finding: **the git-sync helpers are mostly NOT
duplicated — they are provider-specific by design.** Extracting them into a
shared package would be over-engineering with real regression risk, so this
document records the actual topology instead.

## The modules

`gitea-sync`, `github-sync`, `gitlab-sync`, `nextcloud-sync` (all under
`services/web/modules/`, i.e. part of the `@overleaf/web` package) each talk to
a different git host. Their "helper" files look duplicated but are not:

| Helper | gitea | github | gitlab | nextcloud | Verdict |
|---|---|---|---|---|---|
| `GitSyncErrors.mjs` | identical | identical | identical | **superset** (+`ExpiredTokenError`, +`GitSyncInterruptedError`) | near-duplicate; nextcloud diverged (overleaf-cep lineage) |
| `HistoryManager.mjs` | identical | identical | identical | diverged (44 lines) | identical across the 3, but **app-internal-coupled** (imports `../../../../app/src/Features/History/HistoryManager.mjs`, not exposed as a package) |
| `GitMerge.mjs` | module-specific | module-specific | module-specific | n/a (nextcloud uses `GitMergeHelpers.mjs`) | **NOT duplicated** — 310+ line diffs; each imports its provider's `*ApiClient` + `SyncStateManager` |
| `TokenManager.mjs` | module-specific | module-specific | module-specific | n/a | **NOT duplicated** — 100+ line diffs; provider-specific API client + token handling |
| `AccessTokenEncryptorHelper.mjs` | n/a | n/a | n/a | nextcloud | **NOT duplicated** — 4 genuinely different implementations across mendeley/wakatime/zotero/nextcloud (different feature areas) |
| `SyncLock.mjs`, `GitMergeHelpers.mjs` | n/a | n/a | n/a | nextcloud only | not duplicated (single copy) |

## Why not extract

1. **Provider-specific by design.** `GitMerge`/`TokenManager` differ by 100–313
   lines because each provider has its own API client, auth, and merge semantics.
   Unifying them would require a provider-abstraction layer — a real redesign,
   not a dedup.
2. **App-internal coupling.** The shared-looking `HistoryManager.mjs` imports the
   web app's internal `Features/History/HistoryManager` via a deep relative path
   that is not exposed as a package. Moving it to `libraries/` would break that
   import or force exposing an app internal.
3. **Diverged lineage.** nextcloud-sync's helpers came from a different codebase
   (overleaf-cep) and are already a superset/variant. Forcing them onto a shared
   base risks regressions in a module that is not exercised by CI.
4. **Cost/benefit.** Extracting `GitSyncErrors` alone (the only byte-identical
   file) means a new workspace package + ~20 import edits across 3 dormant
   modules + a rebuild, to dedup ~26 lines. The risk to dormant, CI-untested
   modules outweighs the benefit.

## What WOULD make extraction worthwhile

If the git-hosting sync modules ever converge (same API client interface, same
merge semantics), extract behind a provider interface then. Until then, treat
these helpers as intentionally per-module.

## The one real cross-module duplicate

`GitSyncErrors.mjs` is byte-identical across gitea/github/gitlab (nextcloud is a
superset). It is left as-is: it is small, stable, and the dedup is not worth a
rebuild + cross-module import churn for dormant modules. If it grows, revisit.
