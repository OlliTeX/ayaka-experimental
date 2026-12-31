# Upgrade plan: 6.3.4 → 6.4.1 (without losing fork features)

Standing agent rules for upgrades and verification: [AGENTS.md](../AGENTS.md).

Status: PLAN (owner directive 2026-12-24). Evidence base: `/root/difftery`
(container diff of `sharelatex/sharelatex:6.3.4` vs `:6.4.1`, Ubuntu-26.04 noise
removed by the owner) plus a three-way classification against the upstream git
tag `v6.3.4-ext-v5.2` (fetched locally as `upstream-6.3.4` = `d2deb62572`).

Classification artifact: `/root/difftery/classification.tsv` (8 219 source files):

| class | count | meaning | merge rule |
|---|---|---|---|
| BOTH | 346 | upstream changed AND our fork changed | manual three-way merge; fork chrome/theme wins on UI grammar, upstream wins on engine |
| UPSTREAM_ONLY | 1 047 | upstream changed, we did not | adopt or consciously skip per area |
| NEW_IN_641 | 3 734 | new in 6.4.1 (≈2 672 of these are container build artifacts: `.cache/babel-loader`, `public/js`, `public/fonts`) | adopt selectively |
| IDENTICAL | 3 792 | container-export quirk (old export ≠ git tag), no action | — |

## 1. The predicted git-bridge attack — confirmed, and how we answer it

Upstream 6.4.1 release notes (owner relay): git-bridge internal API moved to a
separate internal port, `GIT_BRIDGE_INTERNAL_PORT` (default 8001). Deployment
contract: `GIT_BRIDGE_POSTBACK_BASE_URL` on the git-bridge container must point
at 8001 (`http://git-bridge:8001`), 8001 reachable only from the web container,
and anything proxying `/git/` stays on 8000.

Facts from our tree:
- `services/git-bridge/conf/envsubst_template.json` already parameterises
  `port` (`GIT_BRIDGE_PORT`, default 8000) and `postbackBaseUrl`
  (`GIT_BRIDGE_POSTBACK_BASE_URL`) — the config surface exists.
- Upstream git-bridge source is NOT public (`docker pull sharelatex/git-bridge:6.4.1`
  → access denied; no 6.4.1 source tag on yu-i-i/overleaf-cep), so the internal-port
  split must be implemented in OUR `services/git-bridge` fork.
- psintern compose wires git-bridge at `/data_1/docker/compose/compose.yaml:43`
  (extends `./git-bridge/compose.yaml`); web reaches it via `GIT_BRIDGE_HOST`.

Plan: add a second listener (internal port 8001) in our git-bridge serving the
internal API only, point `postbackBaseUrl` at it, keep 8000 for `/git/` clone
traffic, attach 8001 on the internal docker network only (never publish to host),
and verify with a git-clone + history round-trip on texpreview first (peer field-
verifies), then psintern.

## 2. Conflict-risk surface (BOTH, 346 files) by area

| area | BOTH | expected upstream intent | our competing change |
|---|---|---|---|
| services/history-v1 (+storage scripts) | 20 | storage script rewrite (verify/recover tooling) | our script tweaks |
| services/clsi | 16 | compile-path hardening (sandboxed-only parity) | our hardcoded `SANDBOXED_COMPILES_ENABLED`, LatexRunner edits |
| services/real-time | 12 | socket/presence changes | our socket fixes |
| frontend/js/features/ide-react | 14 | IDE context changes | our ds-nav/rail/theme plumbing |
| frontend/js/features/source-editor | 11 | editor changes | typst visual extensions |
| frontend/js/features/project-list | 10 | sharing modal redesign fallout | ds-nav sidebar, rail |
| app/src/Features/Project | 10 | admin consent, bulk undelete | our admin pages |
| services/document-updater | 8 | doc pipeline | our patches |
| frontend/stylesheets/pages/editor (+components) | 13 | upstream editor chrome | our dark grammar |
| app/src/Features/Subscription | 6 | billing/suspended-user count | our labs/subscription gating |
| test/* | 34 | upstream tests | our test fixes |
| locales | 18 | new strings | our translations |

Rule of thumb per area: engine/protocol files → take upstream wholesale and re-apply
our deltas on top; UI chrome/theme files → take ours and re-apply upstream's
structural changes; locales → regenerate `extracted-translations.seed.json` (source
of truth) after the merge, never hand-merge.

## 3. Upstream improvements worth integrating

- Symbol palette: draw-a-symbol-to-find (new upstream feature) — complements our
  category chips; adopt behind the existing settings grammar.
- File-tree sorting, outline→PDF sync, Focus mode (Layout menu) — editor UX wins.
- Share-project modal redesign (25 upstream-only + 20 new files) — adopt, then
  re-skin with our dark grammar.
- Consent/bulk-undelete/system-message confirmations — adopt (matches our admin
  UX pass; we already added confirmation dialogs elsewhere).
- Suspended users excluded from active-user count — aligns with our instance-stats.
- 50 MiB upload boundary fix, `\abstract` word count — adopt (one-liners).

## 4. Ubuntu 26.04 base switch (owner directive)

- Rewrite `server-ce/Dockerfile-base` onto Ubuntu 26.04 using upstream's package
  set (diff visible in `/root/difftery/history-new.txt` vs `history-old.txt` via
  `compare.sh`); keep our per-SHA base tag convention
  (`ollitex/ayaka-experimental-base:6.3.4-<fullsha>` style, retagged to 6.4.1).
- Consequences to re-verify: font rendering (PDF diffs), ImageMagick policy,
  pandoc/pdftocairo/png2pdf companion images (self-contained bases — rebuild them
  too or keep as-is and note divergence), node toolchain pin inside base.
- Build order: base → main → companions; boot-test main against the develop stack
  mongo/redis network BEFORE any push (standing rule).

## 5. Phases and verification

1. **Base image** (Ubuntu 26.04): build per SHA, boot test, push.
2. **clsi/compile path**: merge BOTH clsi set; keep sandboxed-only hardcode; verify
   sibling spawns on texpreview (peer) and psintern.
3. **git-bridge internal port**: service change + compose wiring; clone/history
   round-trip on texpreview first.
4. **history-v1 / project-history / real-time / document-updater**: adopt upstream
   storage+socket changes, re-apply our deltas.
5. **web backend**: merge the 346 BOTH set area-by-area per §2 rules; admin consent
   and billing count adopted.
6. **frontend**: merge ide-react/source-editor/project-list/stylesheets; re-skin
   adopted upstream features in our grammar; regenerate translation seed.
7. **Feature adoption** (§3) behind existing flags.
8. **Verification matrix**: eslint+typecheck 0-debt gate, jest suites, DOM probes
   (`/tmp/navtest` harnesses), layout-dump contrast audit, boot test, push, notify
   peer over IMAP.

## 6. Owner decisions (2026-12-24) — resolved

- Companions (pandoc / pdftocairo / png2pdf) stay on their current bases; only
  base + main move to Ubuntu 26.04.
- Share-project modal redesign: adopt as-is, then re-skin in our grammar.
- Focus mode and file-tree sorting: adopt now.
- Plan is on the todo board (TODO-ebfbccc5 git-bridge forensics, TODO-398eaef2
  env-friction cleanup, TODO-63750f05 Ubuntu 26.04, TODO-51ee099b feature
  adoption, TODO-e05868ad 346-file merge, TODO-525c51d1 verification/release).

## 7. git-bridge 6.4.1 forensics (container diff, jar-level)

- Still Java: same architecture as ours (`exec java $GIT_BRIDGE_JVM_ARGS -jar
  /git-bridge.jar /conf/runtime.json`). Not a language/stack attack.
- Fat jar 47.4 MB / 20 566 classes (ours, 6.3.4) → 50.6 MB / 22 596 (6.4.1);
  the +2 030 classes are the mongodb java driver (`com/mongodb/**`), matching the
  new runtime-config block `dbStore: {type: sqlite|mongo, mongoConnectionString}`
  plus `GIT_BRIDGE_SHARD` and `start.sh [mongo-import|mongo-rollback]`.
  → optional Mongo-backed store is a new upstream capability, not a threat.
- Breaking part is the port contract only: `internalPort` (default 8001) in the
  runtime template; README: postback base URL targets 8001, `/git/` proxy stays 8000.
- Upstream git-bridge source is NOT public (github.com/overleaf/git-bridge prompts
  for auth), so jar/config diffing is the only visibility; our fork has 208 Java
  sources under `services/git-bridge/src` if we must implement the 8001 listener
  ourselves.
- Texpreview peer's env-friction list (14 items + compose wiring) is captured in
  TODO-398eaef2 for source-side removal before 6.4.1 lands.

## 8. Build-pipeline fixes found en route

- `server-ce/genScript.js` ran `yarn run precompile-pug &` in background BEFORE
  `yarn install` → ERR_MODULE_NOT_FOUND race; now foreground after install
  (`2fa87c789c`).
- The precompile duplicate-meta gate then caught a real regression from the r14
  central user-settings hydration: `layout-base.pug` gained `ol-userSettings`
  while `project/editor/_meta.pug` and `project/list-react.pug` already emitted it
  → removed the two per-view duplicates, layout-base is the single source
  (`5daae5df3d`).
