/**
 * focus-mode — 6.4.1 feature (fork-wired; owner decision 2026-12-24:
 * enabled by default in prod settings). Owner question A (2026-12-24):
 * e2e adaptation — the suite had no spec covering focus mode.
 *
 * The editor layout dropdown (toolbar) carries a focus-mode item that flips
 * IDE rail visibility. This spec asserts the toggle works from either
 * starting state and that the rail actually hides/shows.
 */
import { test, expect } from '@playwright/test'
import { loginRobust, createBlankProject } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'

test.describe.configure({ mode: 'serial' })

test('focus-mode toggle flips IDE rail visibility', async ({ page }) => {
  await loginRobust(page, USER.email, USER.password)
  const pid = await createBlankProject(page)
  expect(pid, 'project id').toMatch(/^[0-9a-f]{24}$/)

  await page.goto('/project/' + pid, { waitUntil: 'commit' })
  const cm = page.locator('.cm-editor')
  await expect(cm.first(), 'cm6 editor mounts').toBeVisible({ timeout: 45_000 })

  const rail = page.locator('.ide-rail')
  const initial = await rail.isVisible().catch(() => false)

  // Open the toolbar layout dropdown and toggle focus mode.
  const trigger = page.locator('.toolbar-item.layout-dropdown button').first()
  await expect(trigger, 'layout dropdown trigger').toBeVisible({ timeout: 20_000 })
  await trigger.click()
  const focusItem = page
    .locator('[id="change-layout-focus-mode"]')
    .or(page.getByRole('menuitem', { name: /focus mode/i }))
  await expect(focusItem.first(), 'focus-mode menu item').toBeVisible({ timeout: 10_000 })
  await focusItem.first().click()
  await page.waitForTimeout(600)

  // Rail visibility must have flipped.
  if (initial) {
    await expect(rail, 'rail hidden while focus mode on').toBeHidden({ timeout: 10_000 })
  } else {
    await expect(rail, 'rail visible while focus mode off').toBeVisible({ timeout: 10_000 })
  }

  // Toggle back — the rail returns.
  await trigger.click()
  await focusItem.first().click()
  await page.waitForTimeout(600)
  if (initial) {
    await expect(rail, 'rail visible while focus mode off').toBeVisible({ timeout: 10_000 })
  } else {
    await expect(rail, 'rail hidden while focus mode on').toBeHidden({ timeout: 10_000 })
  }
})