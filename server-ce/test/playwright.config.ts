// Playwright config for the dense e2e layer (plan: doc/test-plan.md, phase 0).
// Runs against a deployed instance (baseURL); the cypress toolkit suites under
// server-ce/test/toolkit remain the deploy-provisioning harness (make setup/test).
import { defineConfig } from '@playwright/test'

const BASE_URL = process.env.E2E_BASE_URL || 'https://localhost'

export default defineConfig({
  testDir: './playwright/specs',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})
