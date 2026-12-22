// Mechanical template checker for the admin/user-settings page family.
//
// Formalises the /admin/llm/settings page template (owner review 2026-12-22
// r6 C) so future pages are validated against it mechanically instead of by
// eye. See docs/ui-admin-page-template.md for the template itself.
//
// Usage (against a running stack):
//   set -a; . /root/.overleaf-creds; set +a
//   node tools/page-template-check.mjs
//
// Requires playwright-core to be resolvable (repo node_modules, $PLAYWRIGHT_CORE
// or a sibling checkout's node_modules are tried in that order).

import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)
let playwright
try {
  playwright = require('playwright-core')
} catch {
  const extra = [
    process.env.PLAYWRIGHT_CORE ? path.join(process.env.PLAYWRIGHT_CORE, 'playwright-core') : null,
    '/tmp/navtest/node_modules/playwright-core',
  ].filter(Boolean)
  for (const p of extra) {
    try { playwright = require(p); break } catch { /* next */ }
  }
}
if (!playwright) {
  console.error('playwright-core not resolvable; set PLAYWRIGHT_CORE=<dir containing node_modules/playwright-core>')
  process.exit(2)
}

const BASE = process.env.OVERLEAF_BASE || 'https://psintern.neuro.uni-bremen.de'
const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium-browser'
const USER = process.env.OVERLEAF_USER
const PASS = process.env.OVERLEAF_PASS
if (!USER || !PASS) {
  console.error('OVERLEAF_USER / OVERLEAF_PASS must be set')
  process.exit(2)
}

// The template: routes that must render inside the ds-nav sidebar page chrome,
// with a full-column content area and no centred max-width box. `context` says
// whether the page has sub-items and therefore MUST carry the context-sensitive
// switcher section in the rail (owner r9: a single-option page has none).
const ROUTES = [
  { route: '/admin/llm/settings', context: true },
  { route: '/admin/messages', context: true },
  { route: '/admin/active-projects', context: false },
  { route: '/admin/instance-stats', context: true },
  { route: '/admin/user', context: false },
  { route: '/user/settings', context: true },
  { route: '/user/llm-settings', context: true },
  { route: '/user/symbol-palette', context: true },
  { route: '/templates', context: true },
  // the full admin + user-settings family (owner r9: the template covers ALL of them)
  { route: '/admin', context: null },
  { route: '/admin/notifications', context: null },
  { route: '/user/keybind', context: null },
  { route: '/user/highlight', context: null },
  { route: '/user/email-preferences', context: null },
  { route: '/user/project-synchronisation', context: null },
  { route: '/user/reference-managers', context: null },
  { route: '/user/sessions', context: null },
]

// Geometry invariants measured at a 1400x900 viewport (the review viewport).
const H1_LEFT_MIN = 150
const H1_LEFT_MAX = 320
const H1_MIN_WIDTH = 1000 // full content column, not a centred 800px box
const CENTRED_BOX_MAX_WIDTH = '800px'

async function main() {
  const browser = await playwright.chromium.launch({
    headless: true,
    executablePath: CHROME,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()

  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await page.fill('input[type=email]', USER)
  await page.fill('input[type=password]', PASS)
  await page.click('button[type=submit]')
  await page.waitForURL('**/project', { timeout: 30000 })

  let failures = 0
  for (const { route, context: wantContext } of ROUTES) {
    await page.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(2000)
    const result = await page.evaluate(
      ([h1Min, h1Max, h1Width, centred]) => {
        const body = document.body
        const dsNav = body.classList.contains('ds-nav-sidebar-page')
        const main = document.querySelector('#main-content, main')
        const h1 = main ? main.querySelector('h1') : null
        const r = h1 ? h1.getBoundingClientRect() : null
        const centredBox = main
          ? [...main.querySelectorAll('div')].some(d => {
              const cs = getComputedStyle(d)
              return cs.maxWidth === centred && cs.marginLeft === 'auto' && d.getBoundingClientRect().height > 0
            })
          : false
        const header = document.querySelector('.ds-nav-sidebar-header')
        const lower = document.querySelector('.ds-nav-sidebar-lower')
        const chrome = {
          header: !!header && !!header.querySelector('img, svg'),
          lower: !!lower && !!lower.querySelector('.ds-nav-ds-name') && !!lower.querySelector('.ds-nav-page-switcher-item'),
          context: !!document.querySelector('ul.project-list-filters'),
        }
        return { dsNav, h1: r ? { left: Math.round(r.left), width: Math.round(r.width) } : null, centredBox, chrome }
      },
      [H1_LEFT_MIN, H1_LEFT_MAX, H1_MIN_WIDTH, CENTRED_BOX_MAX_WIDTH]
    )
    const checks = []
    checks.push(['ds-nav body class', result.dsNav])
    checks.push(['h1 present', !!result.h1])
    checks.push([`h1 left in [${H1_LEFT_MIN},${H1_LEFT_MAX}]`, !!result.h1 && result.h1.left >= H1_LEFT_MIN && result.h1.left <= H1_LEFT_MAX])
    checks.push([`h1 width >= ${H1_MIN_WIDTH}`, !!result.h1 && result.h1.width >= H1_MIN_WIDTH])
    checks.push(['no centred 800px box', !result.centredBox])
    checks.push(['rail header (logo + title)', result.chrome.header])
    checks.push(['rail lower block (switcher + name)', result.chrome.lower])
    if (wantContext !== null) {
      checks.push([`context section ${wantContext ? 'present' : 'absent'}`, result.chrome.context === wantContext])
    }
    const bad = checks.filter(c => !c[1])
    failures += bad.length
    console.log(
      `${bad.length ? 'FAIL' : 'PASS'} ${route}` +
      (bad.length ? ` -> ${bad.map(b => b[0]).join('; ')}` : '') +
      (result.h1 ? ` (h1 left=${result.h1.left} width=${result.h1.width})` : '')
    )
  }

  await browser.close()
  if (failures) {
    console.error(`\n${failures} template violation(s)`)
    process.exit(1)
  }
  console.log('\nall pages match the /admin/llm/settings template')
}

main().catch(e => { console.error('ERR', e.message); process.exit(1) })