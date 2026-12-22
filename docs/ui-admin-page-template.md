# Admin / user-settings page template

Formalised after owner review rounds 6 and 9 (2026-12-22). The canonical page
is `/admin/llm/settings`; every page in the `/admin/*` and `/user/*` settings
family renders the same chrome and the same content grammar. Validate pages
mechanically with:

```sh
set -a; . /root/.overleaf-creds; set +a   # or export OVERLEAF_USER/OVERLEAF_PASS
node tools/page-template-check.mjs
```

## Left navbar (three blocks, top to bottom)

1. **Header — always.** `.ds-nav-sidebar-header`: brand logo (`.ds-nav-page-switcher-logo`
   linking to `/`) plus `.ds-nav-sidebar-title` (instance name).
2. **Context-sensitive section — only when the page has sub-items.**
   `nav > ul.project-list-filters > li > button.sidebar-filter-button`
   (`.sidebar-filter-button-sub` for nested sub-entries,
   `.sidebar-filter-button-with-icon` when the page defines an icon for an
   entry). The active entry is `li.active > button` with `aria-current="page"`.
   A page with a single option has *no* sub-items: the switcher is suppressed
   entirely (owner r9 B). Switcher content comes from
   `useRailSwitcherEntries` / `attachDomTabsetRail`
   (`frontend/js/shared/components/sidebar/rail-switcher-entries.tsx`), so the
   markup is identical everywhere.
3. **Lower navigation block — always.** `.ds-nav-sidebar-lower`:
   `nav[aria-label="Account and help"] > ul.ds-nav-dropdown-list` with
   `.ds-nav-page-switcher-item` entries (Projects, Library, Templates, Admin,
   Account; Admin/Account are dropdowns), plus the instance name in
   `.ds-nav-ds-name`.

Rail pages set `dsNavSidebar = true` in their pug view; the body then carries
`ds-nav-sidebar-page` and the canonical palette.

## Content

1. **Page header.** A header block with a relevant material-symbols icon, the
   page title in an `h1`, and a one-line description:
   `.llm-settings-header > h1.llm-settings-header-title` +
   `p.llm-settings-header-desc`. The h1 must span the full content column
   (left edge at the rail column, no centred `max-width: 800px` box).
2. **Section boxes.** Content is organised in curved-corner boxes:
   `.llm-settings-section[data-sec="<id>"]` containing
   `.llm-settings-section-header` (icon + title), `p.llm-settings-section-desc`
   and `.llm-settings-section-body`. The box skin comes from the `--wf-*`
   token layer (see below) — not from page-local colours.
3. **Geometry.** At a 1400 px viewport the h1 sits at left ≈ 223 with width ≈
   1165 (identical on the canonical page). Content spans the full column.

## Theme tokens

Both themes are dumped in `docs/ui-admin-page-template.md` history and live in
`foundations/colors.scss` / the LLM module stylesheets:

- Themed set (`--bg-*-themed`, `--content-*-themed`, `--border-*-themed`) maps
  to the dark neutrals under `body[data-theme='default']` and to the light
  neutrals under `body[data-theme='light']`. **Only themed variables may be
  used inside page scopes** — the non-themed names (`--border-secondary`,
  `--bg-body-01`, `--bg-accent-01`) do not exist and their literal fallbacks
  silently paint light cards on dark pages.
- The `--wf-*` panel layer (section-box skin): dark — `--wf-row-hi: #38445a`,
  `--wf-border-in: #46536b`, `--wf-accent: #8fb4e8`; light — `--wf-row-hi:
  #ffffff`, `--wf-border-in: #dfe5ec`, `--wf-accent: #28518f`. Section boxes
  reference these, never hard-coded colours.
- Spacing from the `--spacing-*` scale, radii from `--border-radius-*`,
  content colours from `--content-*-themed`.

## Behaviour rules

- Disabled ghost icon buttons keep readable text (transparent background is
  intentional; text stays AA in both themes).
- Rail dropdown menus must not be clipped by the rail scroll container
  (`useDropdownClipRelease` toggles `body.ol-dropdown-open`).
- Numbered badges are not template chrome; do not reintroduce them.
- New `t('key')` strings require `yarn extract-translations` in `services/web`.

## Related ratchets

- `node tools/lint-ratchet.mjs` (eslint, baseline 346 findings)
- `node tools/typecheck-ratchet.mjs` (typecheck, baseline 168 errors)