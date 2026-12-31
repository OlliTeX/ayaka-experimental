import { randomBytes } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

test.describe.configure({ mode: 'serial' })

async function registerAndLogin(page: Page, account: {
  email: string
  password: string
  first_name: string
  last_name: string
}) {
  await page.goto('/register', { waitUntil: 'domcontentloaded' })
  await page.fill('input[name="first_name"]', account.first_name)
  await page.fill('input[name="last_name"]', account.last_name)
  await page.fill('input[name="email"]', account.email)
  await page.fill('input[name="password"]', account.password)
  await page.click('button[type="submit"]')
  await page.waitForTimeout(2000)
  await loginRobust(page, account.email, account.password)
}

async function deleteProjectAndUser(page: Page, projectId: string, password: string) {
  await page.evaluate(
    async ({ projectId, password }) => {
      const token = document.querySelector(
        'meta[name="ol-csrfToken"]'
      )?.content
      const headers = {
        ...(token ? { 'X-CSRF-TOKEN': token } : {}),
        'Content-Type': 'application/json',
      }
      if (projectId) {
        await fetch(`/project/${projectId}`, {
          method: 'DELETE',
          credentials: 'include',
          headers,
        }).catch(() => {})
      }
      await fetch('/user/delete', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ password }),
      }).catch(() => {})
    },
    { projectId, password }
  )
}

test('client extraction publishes package metadata without the retired GET', async ({
  page,
}) => {
  const suffix = randomBytes(6).toString('hex')
  const packageName = `zzmetadatapkg${suffix}`
  const account = {
    email: `metadata-${suffix}@e2e.test`,
    password: `Metadata-${randomBytes(12).toString('base64url')}`,
    first_name: 'Metadata',
    last_name: 'User',
  }
  let projectId = ''

  try {
    await registerAndLogin(page, account)
    const csrf = await page
      .locator('meta[name="ol-csrfToken"]')
      .getAttribute('content')
    const created = await page.request.post(`${BASE}/project/new`, {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': csrf || '',
      },
      data: JSON.stringify({ projectName: `metadata-${suffix}` }),
    })
    expect(created.status()).toBe(200)
    const createdBody = await created.json()
    projectId = String(createdBody.project_id || '')
    expect(projectId).toMatch(/^[0-9a-f]{24}$/)

    await page.addInitScript(() => {
      ;(window as any).__metadataEvents = []
      window.addEventListener('project:metadata', event => {
        ;(window as any).__metadataEvents.push((event as any).detail)
      })
    })
    await page.goto(`${BASE}/project/${projectId}`, { waitUntil: 'load' })
    await expect(page.locator('.cm-editor').first()).toBeVisible({
      timeout: 90_000,
    })
    await page
      .addStyleTag({
        content: '.modal-link-share.modal.show { display: none !important; }',
      })
      .catch(() => {})

    const editor = page.locator('.cm-content').first()
    await editor.click()
    await page.keyboard.press('Control+A')
    await page.keyboard.press('Delete')
    await page.keyboard.insertText(
      `\\documentclass{article}\n\\usepackage{${packageName}}\n\\begin{document}\nHello\n\\end{document}`
    )

    await expect
      .poll(
        async () => {
          const events = await page.evaluate(
            () => (window as any).__metadataEvents || []
          )
          return JSON.stringify(events).includes(packageName)
        },
        { timeout: 30_000 }
      )
      .toBe(true)

    const retired = await page.request.get(
      `${BASE}/project/${projectId}/metadata`
    )
    expect(retired.status()).toBe(404)
  } finally {
    await deleteProjectAndUser(page, projectId, account.password).catch(() => {})
  }
})
