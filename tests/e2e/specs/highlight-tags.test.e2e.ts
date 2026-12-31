import { test, expect } from '@playwright/test'
import {
  createBlankProject,
  csrfToken,
  loginRobust,
} from '../helpers/auth'
import { USER } from '../fixtures/credentials'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'
const TAG = `ITEM3TAG${Date.now().toString(36).toUpperCase()}`

test('highlight tags persist and decorate matching comments', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  let projectId = ''

  try {
    await loginRobust(page, USER.email, USER.password)
    await page.goto(`${BASE}/user/highlight`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('.highlight-add-row input').waitFor({
      state: 'visible',
      timeout: 30_000,
    })
    const initialCount = await page.locator('.highlight-tag-row').count()
    await page.locator('.highlight-add-row input').fill(TAG)
    await page.locator('.highlight-add-row button').click()
    await expect(page.locator('.highlight-tag-row')).toHaveCount(
      initialCount + 1
    )
    const tagRow = page.locator('.highlight-tag-row').filter({ hasText: TAG })
    await expect(tagRow).toHaveCount(1)
    await expect(tagRow).toContainText(TAG)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('.highlight-tag-row')).toHaveCount(
      initialCount + 1
    )
    await expect(
      page.locator('.highlight-tag-row').filter({ hasText: TAG })
    ).toHaveCount(1)

    projectId = await createBlankProject(page)
    await page.goto(`${BASE}/Project/${projectId}`, {
      waitUntil: 'domcontentloaded',
    })
    const editor = page.locator('.cm-content').first()
    await editor.waitFor({ state: 'visible', timeout: 90_000 })
    await editor.click()
    await page.keyboard.insertText(`\n% ${TAG} verification comment\n`)
    await expect(page.locator('.cm-tag-highlight').first()).toBeVisible({
      timeout: 30_000,
    })
    await expect(page.locator('.cm-tag-highlight').first()).toContainText(TAG)
  } finally {
    if (projectId) {
      const token = await csrfToken(page).catch(() => '')
      await page.request
        .delete(`${BASE}/project/${projectId}`, {
          headers: token ? { 'X-CSRF-Token': token } : {},
        })
        .catch(() => {})
    }
    await page
      .goto(`${BASE}/user/highlight`, { waitUntil: 'domcontentloaded' })
      .catch(() => {})
    const remove = page
      .locator('.highlight-tag-row')
      .filter({ hasText: TAG })
      .locator('button')
      .first()
    if (await remove.count()) {
      await remove.click().catch(() => {})
    }
    await context.close()
  }
})
