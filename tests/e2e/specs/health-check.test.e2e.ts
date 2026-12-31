import { test, expect } from '@playwright/test'

test('server-level health routes replace the old router endpoints', async ({
  request,
}) => {
  const status = await request.get('/status')
  expect(status.status()).toBe(200)
  expect(await status.text()).toContain('web is alive')

  const health = await request.get('/health_check')
  expect(health.status()).toBe(200)
  expect(await health.text()).toContain('web is alive')

  for (const path of [
    '/health_check/api',
    '/health_check/redis',
    '/health_check/mongo',
  ]) {
    const response = await request.get(path)
    expect(response.status(), `${path} should no longer be registered`).toBe(404)
  }
})
