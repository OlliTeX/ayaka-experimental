import { test, expect } from '@playwright/test'

// Dense e2e for the SSRF guard (NetworkGuard) against a deployment WITHOUT the
// GIT_SYNC_ALLOW_PRIVATE_SERVERS escape hatch (plan phase 1). Runs against an
// instance whose variables.env has the hatch commented out, e.g. the guard
// instance at http://127.0.0.1:50180:
//   E2E_PROVIDER=github E2E_BASE_URL=http://127.0.0.1:50180 … test:playwright
// The hatch-ALLOWED path is covered by git-sync-pat.spec.ts on the hatch-on
// instances (e2e2/e2e3). Guard rejections must never store anything.

const PROVIDER = (process.env.E2E_PROVIDER || 'github').toLowerCase()
const ROUTES: Record<string, string> = {
  github: '/user/github-sync',
  gitlab: '/user/gitlab-sync',
  gitea: '/user/gitea-sync',
}
const ADMIN_EMAIL = 'admin@example.com'
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-Vq7#tLm2!xRp9'

const routes = ROUTES[PROVIDER]
let csrfToken = ''
let activePage: import('@playwright/test').Page

test.describe(`SSRF guard rejection (${PROVIDER}, hatch off)`, () => {
  test.beforeEach(async ({ page }) => {
    activePage = page
    await page.goto('/login')
    await page.fill('input[name="email"]', ADMIN_EMAIL)
    await page.fill('input[name="password"]', ADMIN_PASSWORD)
    await page.click('button[type="submit"]')
    await page.waitForURL(/\/project/, { timeout: 30_000 })
    csrfToken = (await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')) || ''
  })

  async function addServer(url: string) {
    const res = await activePage.request.fetch(`${routes}/servers`, {
      method: 'POST',
      headers: { 'X-Csrf-Token': csrfToken },
      data: { url, username: 'e2e-octocat', pat: 'e2e-pat-token' },
    })
    return { status: res.status(), body: await res.json().catch(() => null) }
  }

  test('rejects a private literal address and stores nothing', async ({ page }) => {
    const res = await addServer('http://127.0.0.1:9999')
    expect(res.status).toBe(400)
    expect(String(res.body?.message || res.body?.error || '')).toMatch(/private|reserved/i)
    const list = await page.request.fetch(`${routes}/servers`, { headers: { 'X-Csrf-Token': csrfToken } })
    expect((await list.json()).servers).toHaveLength(0)
  })

  test('rejects localhost and other loopback forms', async ({ page }) => {
    for (const url of ['http://localhost:3000', 'http://[::1]:8080']) {
      const res = await addServer(url)
      expect(res.status).toBe(400)
    }
  })

  test('fails closed on an unresolvable hostname', async ({ page }) => {
    const res = await addServer('http://no-such-host.invalid:1234')
    expect(res.status).toBe(400)
    expect(String(res.body?.message || res.body?.error || '')).toMatch(/resolved|private|reserved|invalid/i)
  })
})
