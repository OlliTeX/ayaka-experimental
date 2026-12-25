/**
 * file-tree-sorting — 6.4.1 feature (file-sort.ts: sort field name|file_type
 * × direction asc|desc; folders always sort by name; docs/files respect the
 * sort). Owner question A (2026-12-24): e2e adaptation — the suite had no
 * spec covering file-tree sorting.
 *
 * Creates three docs whose name order differs from their extension order and
 * asserts: default order is name asc, switching to file_type regroups by
 * extension, and re-clicking the selected field reverses the direction.
 */
import { test, expect } from '@playwright/test'
import { loginRobust, createBlankProject } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'

test.describe.configure({ mode: 'serial' })

/** Create a root-level doc via the file-tree add (New file) button. */
async function createDoc(page: any, name: string): Promise<void> {
  const add = page
    .getByRole('button', { name: /new file/i })
    .or(page.locator('.file-tree-toolbar button', { hasText: /new file/i }))
    .first()
  await expect(add, 'new-file button').toBeVisible({ timeout: 20_000 })
  await add.click()
  await page.waitForTimeout(400)
  const inp = page.locator('input:visible').last()
  await inp.fill(name, { timeout: 5_000 }).catch(() => {})
  await page.keyboard.press('Enter').catch(() => {})
  await page.waitForTimeout(900)
}

/** Index of the tree item whose text contains `name` (-1 when absent). */
async function itemIndex(page: any, name: string): Promise<number> {
  const texts = await page.$$eval('[role="treeitem"]', els =>
    els.map(e => (e.textContent || '').trim())
  )
  return texts.findIndex(t => t.includes(name))
}

test('file-tree sorting: name asc default, file_type regroup, desc reverse', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  const pid = await createBlankProject(page)
  expect(pid, 'project id').toMatch(/^[0-9a-f]{24}$/)

  await page.goto('/editor/' + pid, { waitUntil: 'commit' })
  await expect(page.locator('.cm-editor').first(), 'cm6 editor mounts').toBeVisible({ timeout: 45_000 })

  // Three docs whose name order differs from their extension order.
  await createDoc(page, 'alpha.tex')
  await createDoc(page, 'beta.md')
  await createDoc(page, 'gamma.txt')

  // Default: name asc → alpha, beta, gamma (main.tex may also be present).
  expect(await itemIndex(page, 'alpha.tex'), 'alpha present').toBeGreaterThan(-1)
  expect(await itemIndex(page, 'beta.md'), 'beta present').toBeGreaterThan(-1)
  expect(await itemIndex(page, 'gamma.txt'), 'gamma present').toBeGreaterThan(-1)
  expect(await itemIndex(page, 'alpha.tex')).toBeLessThan(await itemIndex(page, 'beta.md'))
  expect(await itemIndex(page, 'beta.md')).toBeLessThan(await itemIndex(page, 'gamma.txt'))

  // Sort dropdown → File type: extension order md < tex < txt.
  const sortBtn = page.locator('#file-tree-sort-dropdown-btn')
  await expect(sortBtn, 'sort dropdown').toBeVisible({ timeout: 20_000 })
  await sortBtn.click()
  await page
    .getByRole('menuitem', { name: /file.?type/i })
    .first()
    .click({ timeout: 8_000 })
  await page.waitForTimeout(600)
  expect(await itemIndex(page, 'beta.md'), 'file_type: beta first').toBeLessThan(
    await itemIndex(page, 'alpha.tex')
  )
  expect(await itemIndex(page, 'alpha.tex')).toBeLessThan(await itemIndex(page, 'gamma.txt'))

  // Re-click the selected field → direction reverses.
  await sortBtn.click()
  await page
    .getByRole('menuitem', { name: /file.?type/i })
    .first()
    .click({ timeout: 8_000 })
  await page.waitForTimeout(600)
  expect(await itemIndex(page, 'gamma.txt'), 'desc: gamma first').toBeLessThan(
    await itemIndex(page, 'alpha.tex')
  )
  expect(await itemIndex(page, 'alpha.tex')).toBeLessThan(await itemIndex(page, 'beta.md'))
})