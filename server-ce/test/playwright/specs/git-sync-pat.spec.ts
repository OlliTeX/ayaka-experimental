import { test, expect, request as apiRequest } from '@playwright/test'

// Dense e2e for the user-registered PAT git servers (plan phase 1), mirroring
// the cypress toolkit suites for the mock-backed providers. Runs against a
// live deployment:
//   E2E_PROVIDER=github E2E_BASE_URL=http://127.0.0.1:30180 … test:playwright
//   E2E_PROVIDER=gitlab E2E_BASE_URL=http://127.0.0.1:20180 … test:playwright
// (gitea-sync has no host-exposed port by default — its PAT coverage lives in
// the cypress toolkit suite.)
//
// Credentials: the toolkit suites use a fixed test password (helpers/login.ts
// DEFAULT_PASSWORD) — a test constant in the repo, not a secret.

const PROVIDER = (process.env.E2E_PROVIDER || 'github').toLowerCase()
const PROVIDERS: Record<string, { url: string; username: string; routes: string }> = {
  github: { url: 'https://github.com', username: 'e2e-octocat', routes: '/user/github-sync' },
  gitlab: { url: 'https://gitlab.example.com', username: 'e2e-tanuki', routes: '/user/gitlab-sync' },
}
const ADMIN_EMAIL = 'admin@example.com'
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'e2e-Vq7#tLm2!xRp9'
const PAT = 'e2e-pat-token' // matches <PROVIDER>_MOCK_EXTRA_PAT in the mocks' mock.env

const cfg = PROVIDERS[PROVIDER]

let csrfToken = ''
let activePage: import('@playwright/test').Page

async function login(page: import('@playwright/test').Page) {
  await page.goto('/login')
  await page.fill('input[name="email"]', ADMIN_EMAIL)
  await page.fill('input[name="password"]', ADMIN_PASSWORD)
  await page.click('button[type="submit"]')
  await page.waitForURL(/\/project/, { timeout: 30_000 })
  csrfToken = (await page.locator('meta[name="ol-csrfToken"]').getAttribute('content')) || ''
}

test.describe(`user-registered git servers (${PROVIDER})`, () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
    activePage = page
  })

  async function fetchJson(method: string, url: string, body?: unknown) {
    const res = await activePage.request.fetch(url, {
      method: method as never,
      headers: { 'X-Csrf-Token': csrfToken },
      data: body as never,
    })
    const jsonBody = await res.json().catch(() => null)
    return { status: res.status(), body: jsonBody }
  }

  test('registers a server, lists it without secrets, tests it, re-registers, and removes it', async ({ page }) => {
    // register
    let res = await fetchJson('POST', `${cfg.routes}/servers`, {
      url: cfg.url,
      username: cfg.username,
      pat: PAT,
    })
    if (res.status === 400 && /private|reserved/i.test(String(res.body?.message || ''))) {
      // The SSRF guard is active on this instance (hatch off): the mock host
      // resolves to a private address, so the PAT flow cannot register here.
      // Run this spec against a hatch-on instance (e2e2/e2e3) for full coverage.
      test.skip(true, 'SSRF guard active (hatch off) — PAT flow requires a hatch-on instance')
    }
    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(res.body.check.ok).toBe(true)

    // list: no secret fields
    res = await fetchJson('GET', `${cfg.routes}/servers`)
    expect(res.status).toBe(200)
    expect(res.body.servers).toHaveLength(1)
    const server = res.body.servers[0]
    expect(server.url).toBe(cfg.url)
    expect(server.username).toBe(cfg.username)
    expect(server.id).toBe(`${cfg.url}:${cfg.username}`)
    expect(server).not.toHaveProperty('patEncrypted')
    expect(server).not.toHaveProperty('pat')

    // status treats the registered server as connected
    res = await fetchJson('GET', `${cfg.routes}/status`)
    expect(res.status).toBe(200)
    expect(res.body.connected).toBe(true)
    expect(res.body.serverCount).toBe(1)

    // test the connection with the STORED pat
    res = await fetchJson('POST', `${cfg.routes}/servers/test`, { url: cfg.url, username: cfg.username })
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)

    // re-registering replaces, never duplicates
    res = await fetchJson('POST', `${cfg.routes}/servers`, { url: cfg.url, username: cfg.username, pat: PAT })
    expect(res.status).toBe(200)
    res = await fetchJson('GET', `${cfg.routes}/servers`)
    expect(res.body.servers).toHaveLength(1)

    // remove
    res = await fetchJson('DELETE', `${cfg.routes}/servers/${encodeURIComponent(server.id)}`)
    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    res = await fetchJson('GET', `${cfg.routes}/status`)
    expect(res.body.serverCount).toBe(0)
  })

  test('rejects an unauthenticated server call', async () => {
    const anon = await apiRequest.newContext()
    const res = await anon.get(`${cfg.routes}/servers`, { maxRedirects: 0 })
    expect([302, 401]).toContain(res.status())
    await anon.dispose()
  })

  test('rejects a wrong PAT without storing anything', async () => {
    const res = await fetchJson('POST', `${cfg.routes}/servers/test`, {
      url: cfg.url,
      username: cfg.username,
      pat: 'wrong-pat-value',
    })
    expect([400, 401]).toContain(res.status)
    const list = await fetchJson('GET', `${cfg.routes}/servers`)
    expect(list.body.servers).toHaveLength(0)
  })
})
