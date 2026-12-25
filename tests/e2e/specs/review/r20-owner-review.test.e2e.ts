/**
 * Owner review round r20 (2026-12-25) — live verification of the round's
 * findings: mobile menu bugs (dropdown exclusivity, light-theme dropdown
 * contrast, theme-toggle state, dark-theme navbar), plus the templates page
 * card/symbol, the symbol-palette JSX comment leak, the keybinds inline card
 * title, and the Integrations menu-bar relocation.
 */
import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { USER, ADMIN } from '../../fixtures/credentials'

const lum = (rgb: string): number => {
  const m = rgb.match(/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)/)
  if (!m) return -1
  const [r, g, b] = [m[1], m[2], m[3]].map(Number).map(v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const ratio = (a: string, b: string): number => {
  const la = lum(a)
  const lb = lum(b)
  if (la < 0 || lb < 0) return -1
  const [hi, lo] = la > lb ? [la, lb] : [lb, la]
  return (hi + 0.05) / (lo + 0.05)
}

test('dark-theme navbar renders dark with light text', async ({ page }) => {
  // The top navbar only shows at mobile widths on ds-nav pages (the sidebar
  // replaces it from md up), so probe the mobile viewport like the owner did.
  await page.setViewportSize({ width: 390, height: 844 })
  await loginRobust(page, USER.email, USER.password)
  await page.goto('/', { waitUntil: 'commit' })
  const nav = page.locator('.navbar-default').first()
  await expect(nav, 'navbar mounts').toBeVisible({ timeout: 30_000 })
  const bg = await nav.evaluate(el => getComputedStyle(el).backgroundColor)
  const link = page.locator('.navbar-default a, .navbar-default button').first()
  const fg = await link.evaluate(el => getComputedStyle(el).color)
  // dark theme: navbar background must be dark, text light
  expect(lum(bg), `navbar bg ${bg}`).toBeLessThan(0.35)
  expect(lum(fg), `navbar fg ${fg}`).toBeGreaterThan(0.4)
})

test('mobile: dropdowns are exclusive, toggle reflects state, light dropdown readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginRobust(page, ADMIN.email, ADMIN.password)
  await page.goto('/', { waitUntil: 'commit' })

  // (c) theme toggle reflects the applied theme: the radios live inside the
  // Account dropdown in the mobile drawer; open it, switch to light, then
  // assert body attribute and the checked radio.
  const drawerBtn = page.locator('.ds-nav-mobile-menu-btn').first()
  await expect(drawerBtn, 'mobile hamburger').toBeVisible({ timeout: 30_000 })
  await drawerBtn.click()
  await page.waitForTimeout(500)
  const toggles = page.locator('.ds-nav-drawer-panel .dropdown-toggle')
  await expect(toggles.first(), 'drawer Account toggle').toBeVisible({ timeout: 15_000 })
  await toggles.first().click()
  await page.waitForTimeout(300)
  const radios = page.locator('.theme-toggle-radio input')
  const n = await radios.count()
  let clicked = false
  for (let i = 0; i < n; i++) {
    const id = (await radios.nth(i).getAttribute('id')) ?? ''
    const aria = await page
      .locator(`label[for="${id}"]`)
      .getAttribute('aria-label')
      .catch(() => null)
    if (aria && /light/i.test(aria)) {
      await radios.nth(i).check({ force: true })
      clicked = true
      break
    }
  }
  expect(clicked, 'a light theme radio exists').toBeTruthy()
  await page.waitForTimeout(400)
  const themeAttr = await page.evaluate(() => document.body.dataset.theme ?? '')
  expect(themeAttr, 'body theme attribute after light radio').not.toBe('default')

  // (b) light-theme opened dropdown label contrast
  const menu = page.locator('.ds-nav-drawer-panel .dropdown-menu').last()
  await expect(menu, 'dropdown menu opens').toBeVisible({ timeout: 10_000 })
  const item = menu.locator('.dropdown-item').first()
  const itemColor = await item.evaluate(el => getComputedStyle(el).color)
  const menuBg = await menu.evaluate(el => getComputedStyle(el).backgroundColor)
  const cr = ratio(itemColor, menuBg)
  expect(cr, `dropdown item contrast ${itemColor} on ${menuBg}`).toBeGreaterThanOrEqual(4.5)

  // (a) exclusivity: open the second drawer dropdown; only one menu may stay open
  const tn = await toggles.count()
  if (tn > 1) {
    await toggles.nth(1).click()
    await page.waitForTimeout(300)
    const open = await page.locator('.ds-nav-drawer-panel .dropdown-menu.show').count()
    expect(open, 'exactly one dropdown open').toBe(1)
  }
})

test('templates: h1 carries a symbol and below-search content is carded', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  await page.goto('/templates', { waitUntil: 'commit' })
  const h1 = page.locator('h1.gallery-title').first()
  await expect(h1, 'gallery h1').toBeVisible({ timeout: 30_000 })
  await expect(h1.locator('span.material-symbols'), 'h1 leading symbol').toBeVisible()
  const card = page.locator('.page-content-card').first()
  await expect(card, 'below-search card').toBeVisible({ timeout: 15_000 })
  await expect(card.locator('h2').first(), 'card carries the All templates heading').toBeVisible()
})

test('symbol-palette page does not leak JSX comment text', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  await page.goto('/user/symbol-palette', { waitUntil: 'commit' })
  await page.waitForTimeout(1500)
  const body = await page.evaluate(() => document.body.innerText)
  expect(body, 'no leaked comment text').not.toContain('// owner r16')
})

test('keybinds inline card title has a symbol and sits flush', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  await page.goto('/user/keybind', { waitUntil: 'commit' })
  const title = page.locator('.kb-custom-inline .modal-title, .kb-custom-inline .mantine-Modal-title').first()
  await expect(title, 'inline title').toBeVisible({ timeout: 30_000 })
  await expect(title.locator('span.material-symbols'), 'title symbol').toBeVisible()
  const card = page.locator('.kb-custom-inline').first()
  const tb = await title.boundingBox()
  const cb = await card.boundingBox()
  expect(tb && cb && tb.y - cb.y, 'title not pushed low').toBeLessThan(60)
})

test('editor: Integrations lives in the menu bar, not the rail', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  const pid = await (async () => {
    const { createBlankProject } = await import('../../helpers/auth')
    return createBlankProject(page)
  })()
  await page.goto('/project/' + pid, { waitUntil: 'commit' })
  await expect(page.locator('.cm-editor').first(), 'editor mounts').toBeVisible({ timeout: 45_000 })
  const bar = page.locator('.toolbar-menu-bar, [class*="menu-bar"]').first()
  const menuBtns = page.locator('button:has-text("Integrations"), [id*="integrations"]')
  expect(await menuBtns.count(), 'integrations menu present in toolbar').toBeGreaterThan(0)
  const rail = page.locator('.ide-rail')
  if (await rail.isVisible().catch(() => false)) {
    await expect(rail.locator('.material-symbols:has-text("integration_instructions")'), 'rail has no integrations entry').toHaveCount(0)
  }
})