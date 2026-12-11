import { test, expect } from '@playwright/test'

// Phase-3 editor/UI page flows (plan TODO-6f4e9ca4). The keybindings page
// (/user/keybind) used to 500 behind missing imports (fixed 0d1a627508);
// this pins it: logged-in users get the page, anonymous visitors are sent
// to the login flow. Editor-internal flows (draw-a-symbol canvas, word-count
// modal) stay cypress/visual — see doc/test-plan.md.

const ADMIN_EMAIL = 'admin@example.com'
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-Vq7#tLm2!xRp9'

test.describe('editor/UI pages', () => {
  test('the keybindings page loads for a logged-in user', async ({ page }) => {
    await page.goto('/login')
    await page.fill('input[name="email"]', ADMIN_EMAIL)
    await page.fill('input[name="password"]', ADMIN_PASSWORD)
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/project/, { timeout: 30_000 })

    const res = await page.goto('/user/keybind')
    expect(res?.status()).toBe(200)
    // the page must not be an error page
    await expect(page.locator('body')).toContainText(/keybind|keyboard|shortcut/i, {
      timeout: 15_000,
    })
  })

  test('the keybindings page redirects anonymous visitors to login', async ({ browser }) => {
    const anon = await browser.newContext()
    const page = await anon.newPage()
    const res = await page.goto('/user/keybind')
    expect([200, 302]).toContain(res?.status() ?? 0)
    // whatever the status, an anonymous visitor never sees the keybind UI
    await page.waitForLoadState('domcontentloaded')
    await expect(page.locator('input[name="password"]')).toBeVisible({ timeout: 15_000 })
    await anon.close()
  })
})
