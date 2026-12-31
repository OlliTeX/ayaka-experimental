import { test, expect } from '@playwright/test'
import { loginRobust } from '../helpers/auth'
import { USER } from '../fixtures/credentials'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

async function login(page: any) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' })
  await loginRobust(page, USER.email, USER.password)
}

test.describe('post-login static asset redirects', () => {
  test('a service worker asset request does not become the login target', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      const asset = await context.request.get(`${BASE}/sw.js?v=1`)
      expect(asset.status(), 'service worker asset is available').toBe(200)

      await login(page)

      const url = new URL(page.url())
      expect(url.pathname, 'login lands on the project list').toBe('/project')
      expect(url.pathname, 'the asset path is not used as the redirect').not.toBe(
        '/sw.js'
      )
    } finally {
      await context.close()
    }
  })

  test('a legitimate protected-page redirect is preserved', async ({
    browser,
  }) => {
    const context = await browser.newContext()
    try {
      const page = await context.newPage()
      await page.goto(`${BASE}/project?v=file.png`, {
        waitUntil: 'domcontentloaded',
      })
      await login(page)

      const url = new URL(page.url())
      expect(url.pathname, 'login returns to the requested project page').toBe(
        '/project'
      )
      expect(url.searchParams.get('v'), 'the original query is preserved').toBe(
        'file.png'
      )
    } finally {
      await context.close()
    }
  })
})
