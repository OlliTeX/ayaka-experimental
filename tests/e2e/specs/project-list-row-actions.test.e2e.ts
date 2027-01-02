import { test, expect } from '@playwright/test'
import { USER } from '../fixtures/credentials'
import { loginRobust } from '../helpers/auth'
import { killProject, mkProject } from '../parity/harness'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

test('Escape dismisses row actions and re-arms on another row', async ({
  page,
}) => {
  const suffix = Date.now().toString(36)
  const firstName = `e2e-row-actions-a-${suffix}`
  const secondName = `e2e-row-actions-b-${suffix}`
  const projectIds: string[] = []

  try {
    await loginRobust(
      page,
      process.env.ROW_ACTION_EMAIL || USER.email,
      process.env.ROW_ACTION_PASSWORD || USER.password
    )
    for (const name of [firstName, secondName]) {
      const project = await mkProject(page, name)
      projectIds.push(project._id)
    }

    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const firstLink = page.getByRole('link', { name: firstName, exact: true })
    const secondLink = page.getByRole('link', { name: secondName, exact: true })
    await firstLink.waitFor({ state: 'visible', timeout: 60_000 })
    await secondLink.waitFor({ state: 'visible', timeout: 60_000 })

    const firstRow = firstLink.locator('xpath=ancestor::tr[1]')
    await firstLink.hover()
    await page.keyboard.press('Escape')
    await expect(firstRow).toHaveClass(/dash-actions-dismissed/)

    await secondLink.hover()
    await expect(firstRow).not.toHaveClass(/dash-actions-dismissed/)
  } finally {
    for (const projectId of projectIds) {
      await killProject(page, projectId).catch(() => {})
    }
  }
})
