import { test, expect, type Page } from '@playwright/test'
import { USER } from '../../fixtures/credentials'
import { killProject } from '../../parity/harness'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

test.describe.configure({ mode: 'serial' })

async function login(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill(USER.email)
  await page.locator('#password').fill(USER.password)
  await Promise.all([
    page.waitForURL(
      (url) =>
        url.pathname === '/project' || url.pathname.startsWith('/project/'),
      { timeout: 30_000 },
    ),
    page.locator('button[type="submit"]').click(),
  ])
}

test('download command links open in a separate browsing context', async ({
  page,
}) => {
  let projectId = ''
  try {
    await login(page)
    const csrf = await page
      .locator('meta[name="ol-csrfToken"]')
      .getAttribute('content')
    const created = await page.request.post(`${BASE}/project/new`, {
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-TOKEN': csrf || '',
      },
      data: JSON.stringify({ projectName: 'e2e-command-links' }),
    })
    expect(created.status()).toBe(200)
    const createdBody = await created.json()
    projectId = String(createdBody.project_id || '')
    expect(projectId).toMatch(/^[0-9a-f]{24}$/)

    await page.goto(`${BASE}/project/${projectId}`, { waitUntil: 'load' })
    await expect(page.locator('.cm-editor').first()).toBeVisible({
      timeout: 90_000,
    })
    await page
      .addStyleTag({
        content: '.modal-link-share.modal.show { display: none !important; }',
      })
      .catch(() => {})

    const fileToggle = page
      .locator('button, [role="button"], [role="menuitem"]')
      .filter({ hasText: /^file$/i })
      .first()
    await fileToggle.click()

    const downloadGroup = page
      .getByRole('menuitem', { name: /^download$/i })
      .first()
    if (await downloadGroup.isVisible().catch(() => false)) {
      await downloadGroup.click()
    }

    const sourceLink = page
      .getByRole('menuitem', { name: /download as source/i })
      .first()
    await expect(sourceLink).toBeVisible({ timeout: 15_000 })
    await expect(sourceLink).toHaveAttribute('target', '_blank')
    await expect(sourceLink).toHaveAttribute('rel', 'noreferrer')
  } finally {
    if (projectId) await killProject(page, projectId).catch(() => {})
  }
})
