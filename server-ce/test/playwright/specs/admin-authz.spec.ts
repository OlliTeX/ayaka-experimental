import { test, expect } from '@playwright/test'

// Dense e2e for the admin authorization matrix (plan phase 1): every /admin
// route must reject non-admins and serve admins. Runs against any live
// deployment (E2E_BASE_URL). The non-admin user is created through the admin
// API itself, so the spec is self-contained.

const ADMIN_EMAIL = 'admin@example.com'
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-Vq7#tLm2!xRp9'
const NONADMIN_EMAIL = `pw-nonadmin-${Date.now()}@example.com`
const NONADMIN_PASSWORD = process.env.E2E_NONADMIN_PASSWORD || 'e2e-Vq7#tLm2!xRp9' // same proven HIBP-safe test password as the cypress helpers

let csrfToken = ''

test.describe('admin authorization matrix', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login')
    await page.fill('input[name="email"]', ADMIN_EMAIL)
    await page.fill('input[name="password"]', ADMIN_PASSWORD)
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/project/, { timeout: 30_000 })
    csrfToken = (await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')) || ''
  })

  test('admin can reach the admin routes', async ({ page }) => {
    const res = await page.request.get('/admin/user', { headers: { 'X-Csrf-Token': csrfToken } })
    expect(res.status()).toBe(200)
  })

  test('a non-admin is rejected on every admin route but keeps normal access', async ({ page, browser }) => {
    // create a plain user through the admin API (same route the cypress
    // helpers use: POST /admin/register → setNewPasswordUrl)
    const created = await page.request.post('/admin/register', {
      headers: { 'X-Csrf-Token': csrfToken },
      data: { email: NONADMIN_EMAIL },
    })
    expect([200, 201]).toContain(created.status())
    const createdBody = await created.json().catch(() => null)
    const activateUrl = createdBody?.setNewPasswordUrl
    expect(activateUrl, 'setNewPasswordUrl present in the create response').toBeTruthy()

    // activate through the tokenised form — activation also logs the user in
    const context = await browser.newContext()
    const nonAdminPage = await context.newPage()
    // setNewPasswordUrl carries the deployment's INTERNAL hostname
    // (http://sharelatex/…); resolve it against the public baseURL instead
    const activatePath = new URL(String(activateUrl))
    await nonAdminPage.goto(activatePath.pathname + activatePath.search)
    // The tokenised URL may show an activation form OR activate the account
    // directly and land on an authenticated page — handle both.
    const pwInput = nonAdminPage.locator('input[name="password"]')
    await pwInput.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => {})
    if (await pwInput.count()) {
      await pwInput.fill(NONADMIN_PASSWORD)
      await nonAdminPage.getByRole('button', { name: 'Activate' }).click()
    }
    await nonAdminPage.waitForFunction(() => location.pathname.startsWith('/project'), undefined, { timeout: 30_000 })
    const userCsrf = (await nonAdminPage.locator('meta[name="ol-csrfToken"]').getAttribute('content')) || ''

    // every admin route must refuse (the middleware REDIRECTS browser-style
    // requests, so do not follow redirects when asserting)
    for (const route of ['/admin/user', '/admin/users/list']) {
      const res = await nonAdminPage.request.get(route, {
        headers: { 'X-Csrf-Token': userCsrf },
        maxRedirects: 0,
      })
      expect([302, 401, 403]).toContain(res.status())
    }
    const post = await nonAdminPage.request.post('/admin/user/create', {
      headers: { 'X-Csrf-Token': userCsrf },
      data: { email: 'pw-should-not-exist@example.com', admin: false },
      maxRedirects: 0,
    })
    expect([302, 401, 403]).toContain(post.status())

    // …but the non-admin keeps normal access
    const proj = await nonAdminPage.request.get('/project', { headers: { 'X-Csrf-Token': userCsrf } })
    expect(proj.status()).toBe(200)

    await context.close()
  })
})
