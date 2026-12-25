import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'

test('debug mobile drawer radios', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await loginRobust(page, USER.email, USER.password)
  await page.goto('/', { waitUntil: 'commit' })
  await page.waitForTimeout(2500)
  const btn = page.locator('.ds-nav-mobile-menu-btn')
  await btn.first().click()
  await page.waitForTimeout(600)
  const panelToggles = await page.locator('.ds-nav-drawer-panel .dropdown-toggle').count()
  const anyToggles = await page.locator('.dropdown-toggle:visible').count()
  if (anyToggles) {
    await page.locator('.dropdown-toggle:visible').first().click()
    await page.waitForTimeout(500)
  }
  const radios = await page.locator('.theme-toggle-radio input').count()
  const labels = await page.locator('.theme-toggle-radio label').evaluateAll(els =>
    els.map(el => el.getAttribute('aria-label'))
  )
  const bodyTheme = await page.evaluate(() => document.body.dataset.theme ?? '(none)')
  const vars = await page.evaluate(() => {
    const nav = document.querySelector('.navbar-default')
    const cs = getComputedStyle(nav)
    const first = nav.querySelector('a, button')
    return {
      theme: document.body.dataset.theme,
      linkVar: cs.getPropertyValue('--navbar-link-color').trim(),
      titleVar: cs.getPropertyValue('--navbar-title-color').trim(),
      firstTag: first ? first.tagName + '.' + first.className : '(none)',
      firstColor: first ? getComputedStyle(first).color : '(none)',
      cpd: getComputedStyle(document.body).getPropertyValue('--content-primary-dark').trim(),
    }
  })
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ panelToggles, anyToggles, radios, labels, bodyTheme, vars }))
  expect(true).toBe(true)
})