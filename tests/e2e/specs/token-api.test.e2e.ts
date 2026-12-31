import { test, expect } from '@playwright/test'
import { loginRobust } from '../helpers/auth'
import { api } from '../parity/harness'
import { USER } from '../fixtures/credentials'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'
const MARKER = `TOKEN_API_COMMENT_${Date.now()}`

test('token-api authenticates and creates a review comment', async ({
  page,
  context,
}) => {
  await loginRobust(page, USER.email, USER.password)
  let projectId = ''
  let initialTokenIds = new Set<string>()

  try {
    const beforeTokens = await api(page, 'GET', '/oauth/personal-access-tokens')
    const beforeBody: any = await beforeTokens.json().catch(() => [])
    initialTokenIds = new Set(
      (Array.isArray(beforeBody) ? beforeBody : []).map((token: any) =>
        String(token._id),
      ),
    )

    const created = await api(page, 'POST', '/project/new', {
      projectName: 'e2e-token-api',
    })
    expect(created.status()).toBeLessThan(300)
    const project: any = await created.json().catch(() => ({}))
    projectId = project.project_id || project._id
    expect(projectId).toMatch(/^[0-9a-f]{24}$/)

    await page.goto(`${BASE}/Project/${projectId}`, {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('.cm-content').first().waitFor({
      state: 'visible',
      timeout: 90_000,
    })

    const patResponse = await api(page, 'POST', '/oauth/personal-access-tokens')
    expect([200, 201, 202, 204].includes(patResponse.status())).toBe(true)
    const pat: any = await patResponse.json().catch(() => ({}))
    const token = pat.accessToken || ''
    expect(token).toMatch(/^olp_/)
    const auth = { Authorization: `Bearer ${token}` }

    const threads = await context.request.get(
      `${BASE}/api/v1/project/${projectId}/threads`,
      { headers: auth },
    )
    expect(threads.status(), 'authenticated thread list').toBe(200)
    const threadBody: any = await threads.json().catch(() => ({}))
    expect(Array.isArray(threadBody.threads)).toBe(true)

    const comment = await context.request.post(
      `${BASE}/api/v1/project/${projectId}/comments`,
      {
        headers: auth,
        data: {
          file: 'main.tex',
          quote: 'Introduction',
          content: MARKER,
        },
      },
    )
    expect(comment.status(), 'create comment').toBeLessThan(300)
    const commentBody: any = await comment.json().catch(() => ({}))
    expect(commentBody).toMatchObject({
      file: 'main.tex',
      quote: 'Introduction',
      line: 12,
      message: { content: MARKER },
    })
    expect(commentBody.doc_id).toMatch(/^[0-9a-f]{24}$/)
    expect(commentBody.thread_id).toMatch(/^[0-9a-f]{24}$/)

    const after = await context.request.get(
      `${BASE}/api/v1/project/${projectId}/threads`,
      { headers: auth },
    )
    expect(after.status()).toBe(200)
    const afterBody: any = await after.json().catch(() => ({}))
    expect(JSON.stringify(afterBody)).toContain(MARKER)

    const unauthorized = await context.request.get(
      `${BASE}/api/v1/project/${projectId}/threads`,
      { headers: { Authorization: 'Bearer olp_not-a-real-token' } },
    )
    expect(unauthorized.status()).toBe(401)
  } finally {
    if (projectId) {
      await api(page, 'DELETE', `/project/${projectId}`).catch(() => {})
    }
    const tokens = await api(
      page,
      'GET',
      '/oauth/personal-access-tokens',
    ).catch(() => null)
    if (tokens) {
      const body: any = await tokens.json().catch(() => [])
      for (const token of Array.isArray(body) ? body : []) {
        if (!initialTokenIds.has(String(token._id))) {
          await api(
            page,
            'DELETE',
            `/oauth/personal-access-tokens/${token._id}`,
          ).catch(() => {})
        }
      }
    }
  }
})
