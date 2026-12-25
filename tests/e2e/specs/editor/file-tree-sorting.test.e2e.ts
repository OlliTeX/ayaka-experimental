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

/** The fork opens the share-project modal on a freshly created project; it
 * intercepts pointer events over the file tree. Close buttons/Escape don't
 * dismiss it reliably, so hide it out of the pointer path with an injected
 * stylesheet (survives React re-renders; inline styles do not). Only the
 * share-project modal is hidden — the on-demand "Add files" modal is part of
 * the flow under test. */
async function dismissOpenModal(page: any): Promise<void> {
  await page
    .addStyleTag({ content: '.modal-link-share.modal.show { display: none !important; }' })
    .catch(() => {})
  await page.waitForTimeout(300)
}

/** Create a root-level doc via the file-tree add control. */
async function createDoc(page: any, name: string): Promise<void> {
  // The fork's file-tree toolbar exposes an "Add" button whose menu merges
  // per-file actions with "New file"/"New folder"/"Upload"; picking "New
  // file" opens an "Add files" modal whose name field is an <input
  // placeholder="File Name">.
  const add = page.locator('[role="tabpanel"]:has-text("File tree") button:has-text("Add")').first()
  await expect(add, 'file-tree add button').toBeVisible({ timeout: 20_000 })
  await add.click()
  const menuItem = page.locator('[role="menuitem"]:has-text("New file")').first()
  await expect(menuItem, 'New file menu item').toBeVisible({ timeout: 5_000 })
  await menuItem.click({ timeout: 5_000 })
  const nameInput = page
    .locator('[role="dialog"] input[placeholder="File Name"], [role="dialog"] input.form-control')
    .first()
  await expect(nameInput, 'add-files name input').toBeVisible({ timeout: 5_000 })
  await nameInput.fill(name)
  await page.keyboard.press('Enter').catch(() => {})
  await page.waitForTimeout(600)
  // Enter may not confirm the modal; fall back to its confirm button.
  if (await page.locator('[role="dialog"].modal.show').count()) {
    const confirm = page
      .locator('[role="dialog"] button:has-text("Add"), [role="dialog"] button:has-text("Create")')
      .first()
    await confirm.click({ timeout: 5_000 }).catch(() => {})
  }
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

  await page.goto('/project/' + pid, { waitUntil: 'commit' })
  await expect(page.locator('.cm-editor').first(), 'cm6 editor mounts').toBeVisible({ timeout: 45_000 })
  await dismissOpenModal(page)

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