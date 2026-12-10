// Phase-0 smoke: proves the Playwright stack (browser, config, TLS, network,
// app response) against the deployed instance. No credentials required.
import { test, expect } from '@playwright/test'

test('the login page renders with its form', async ({ page }) => {
  await page.goto('/login')
  await expect(page.locator('form')).toHaveCount(1)
  await expect(page.locator('input[name="email"], #email').first()).toBeVisible()
})

test('an unauthenticated API-ish page redirects to login', async ({ page }) => {
  await page.goto('/project')
  await expect(page).toHaveURL(/\/login/)
})
