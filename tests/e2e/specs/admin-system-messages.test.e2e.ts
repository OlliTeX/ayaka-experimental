import { test, expect } from '@playwright/test'
import {
  createBlankProject,
  loginRobust,
} from '../helpers/auth'
import { ADMIN } from '../fixtures/credentials'
import { killProject } from '../parity/harness'

async function csrf(page: import('playwright').Page): Promise<string | null> {
  return await page
    .locator('meta[name="ol-csrfToken"]')
    .getAttribute('content')
    .catch(() => null)
}

async function adminApi(
  page: import('playwright').Page,
  method: 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
) {
  const token = await csrf(page)
  return await page.request.fetch(path, {
    method,
    headers: {
      ...(token ? { 'X-CSRF-TOKEN': token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    data: body === undefined ? undefined : JSON.stringify(body),
  })
}

test.describe.configure({ mode: 'serial' })

test('admin system-message controls and surface round-trip', async ({
  page,
  browser,
}) => {
  const content = `e2e-system-message-${Date.now()}`
  let created = false
  let messageId: string | undefined
  let projectId: string | undefined
  let authContext: import('playwright').BrowserContext | undefined

  try {
    await loginRobust(page, ADMIN.email, ADMIN.password)
    const createResponse = await adminApi(page, 'POST', '/admin/messages', {
      content,
      placements: [],
      unremovable: false,
    })
    expect(createResponse.status()).toBeLessThan(400)
    created = true

    await page.goto('/admin/messages', { waitUntil: 'load' })
    await expect(page.locator('.sm-system-messages')).toBeVisible({
      timeout: 30_000,
    })
    await page
      .locator('button')
      .filter({ hasText: 'Current messages' })
      .first()
      .click()

    const row = page
      .locator('[data-sm-message-id]')
      .filter({ hasText: content })
    await expect(row).toBeVisible({ timeout: 30_000 })
    messageId = (await row.getAttribute('data-sm-message-id')) ?? undefined
    expect(messageId).toBeTruthy()

    const placementResponse = page.waitForResponse(
      response =>
        response.request().method() === 'PATCH' &&
        response.url().includes('/admin/messages/')
    )
    await row
      .getByRole('checkbox', { name: 'Placement: Editor (IDE)' })
      .click()
    expect((await placementResponse).status()).toBeLessThan(400)

    const unremovableResponse = page.waitForResponse(
      response =>
        response.request().method() === 'PATCH' &&
        response.url().includes('/admin/messages/')
    )
    await row.getByRole('switch').click()
    expect((await unremovableResponse).status()).toBeLessThan(400)

    // Both changes survive a full page reload.
    await page.reload({ waitUntil: 'load' })
    await page
      .locator('button')
      .filter({ hasText: 'Current messages' })
      .first()
      .click()
    const reloadedRow = page
      .locator('[data-sm-message-id]')
      .filter({ hasText: content })
    await expect(reloadedRow).toBeVisible({ timeout: 30_000 })
    await expect(
      reloadedRow.getByRole('checkbox', { name: 'Placement: Editor (IDE)' })
    ).toHaveAttribute('aria-checked', 'true')
    await expect(reloadedRow.getByRole('switch')).toHaveAttribute(
      'aria-checked',
      'false'
    )

    // The editor-scoped, unremovable message is visible without a dismiss X.
    projectId = await createBlankProject(page)
    await page.goto(`/project/${projectId}`, { waitUntil: 'load' })
    await expect(page.locator('.cm-editor').first()).toBeVisible({
      timeout: 90_000,
    })
    const editorMessage = page
      .locator('li.system-message')
      .filter({ hasText: content })
    await expect(editorMessage).toBeVisible({ timeout: 45_000 })
    await expect(editorMessage.getByRole('button')).toHaveCount(0)

    // Move the same message to the auth surface and verify it anonymously.
    const authUpdate = await adminApi(
      page,
      'PATCH',
      `/admin/messages/${messageId}`,
      { placements: ['auth'] }
    )
    expect(authUpdate.status()).toBeLessThan(400)
    authContext = await browser.newContext()
    const authPage = await authContext.newPage()
    await authPage.goto('/login', { waitUntil: 'load' })
    const authMessage = authPage
      .locator('li.system-message')
      .filter({ hasText: content })
    await expect(authMessage).toBeVisible({ timeout: 45_000 })
    await expect(authMessage.getByRole('button')).toHaveCount(0)
    await authContext.close()
    authContext = undefined

    await page.goto('/admin/messages', { waitUntil: 'load' })
    await page
      .locator('button')
      .filter({ hasText: 'Current messages' })
      .first()
      .click()
    const finalRow = page
      .locator('[data-sm-message-id]')
      .filter({ hasText: content })
    await expect(finalRow).toBeVisible({ timeout: 30_000 })
    const deleteResponse = page.waitForResponse(
      response =>
        response.request().method() === 'DELETE' &&
        response.url().includes('/admin/messages/')
    )
    await finalRow.getByRole('button', { name: /Delete message/ }).click()
    expect((await deleteResponse).status()).toBeLessThan(400)
    await expect(page.getByText('Message deleted.')).toBeVisible()
    created = false
  } finally {
    if (authContext) await authContext.close()
    if (projectId) await killProject(page, projectId)
    if (created) {
      const listResponse = await adminApi(page, 'POST', '/admin/messages/list', {})
      if (listResponse.ok()) {
        const messages = await listResponse.json()
        const message = messages.find(
          (item: { content?: string }) => item.content === content
        )
        if (message?._id) {
          await adminApi(page, 'DELETE', `/admin/messages/${message._id}`)
        }
      }
    }
  }
})
