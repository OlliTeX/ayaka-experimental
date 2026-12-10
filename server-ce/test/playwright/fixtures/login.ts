// Auth fixture: logs in once per worker and reuses the storage state.
// Credentials come from the environment (never committed):
//   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD
// Optional extra users follow the same E2E_<NAME>_EMAIL/_PASSWORD pattern.
import { test as base, expect, request } from '@playwright/test'

export interface Creds { email: string; password: string }

export function adminCreds(): Creds {
  const email = process.env.E2E_ADMIN_EMAIL || 'admin@example.com'
  const password = process.env.E2E_ADMIN_PASSWORD
  if (!password) throw new Error('E2E_ADMIN_PASSWORD is not set')
  return { email, password }
}

// Logs in through the real form (session cookie + CSRF handled by the app).
export async function login(page: import('@playwright/test').Page, creds: Creds) {
  await page.goto('/login')
  await page.fill('input[name="email"], #email', creds.email)
  await page.fill('input[name="password"], #password', creds.password)
  await page.click('button[type="submit"]')
  await page.waitForURL(/\/(project|home|admin)/, { timeout: 30_000 })
}
