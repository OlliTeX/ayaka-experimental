import { test, expect } from '@playwright/test'
import { loginRobust, authFetch } from '../helpers/auth'
import { killProject } from '../parity/harness'
import { ADMIN, USER } from '../fixtures/credentials'

test.describe('6.4.1 compile-flow adoption', () => {
  test.setTimeout(600_000)

  test('normal blank-project compile returns a successful build and PDF', async ({ page, browser }) => {
    let projectId = ''
    try {
      await loginRobust(page, USER.email, USER.password)

      const created = await authFetch(page.context(), page, 'POST', '/project/new', {
        projectName: `compile-flow-${Date.now().toString(36)}`,
      })
      expect(created.status()).toBe(200)
      const createdBody = await created.json()
      projectId = String(createdBody.project_id || createdBody.project?._id || '')
      expect(projectId).toMatch(/^[0-9a-f]{24}$/)

      // Compile before opening the editor so its automatic initial compile
      // cannot race this explicit request. The monolith uses strict request
      // validation in enforce-log mode.
      let body: any = {}
      const transientStatuses = new Set(['compile-in-progress', 'too-recently-compiled', 'pending'])
      for (let attempt = 0; attempt < 60; attempt++) {
        const compiled = await authFetch(page.context(), page, 'POST', `/project/${projectId}/compile`, {
          rootResourcePath: 'main.tex',
        })
        expect(compiled.status()).toBe(200)
        body = await compiled.json()
        if (body.status === 'success') break
        expect(transientStatuses.has(body.status), `unexpected compile status: ${JSON.stringify(body)}`).toBe(true)
        await page.waitForTimeout(2_000)
      }
      expect(body.status).toBe('success')
      const pdf = body.outputFiles?.find((file: any) => file.path === 'output.pdf')
      expect(pdf?.url, 'compile response contains output.pdf').toBeTruthy()
      const pdfResponse = await page.context().request.get(pdf.url)
      expect(pdfResponse.status()).toBe(200)
      expect((await pdfResponse.body()).subarray(0, 4).toString('latin1')).toBe('%PDF')

      // The adopted editor must still mount after the build.
      await page.goto(`/Project/${projectId}`, { waitUntil: 'domcontentloaded' })
      await page.locator('.cm-editor').first().waitFor({ timeout: 90_000 })
    } finally {
      if (projectId) {
        const cleanupContext = await browser.newContext()
        const cleanupPage = await cleanupContext.newPage()
        await loginRobust(cleanupPage, ADMIN.email, ADMIN.password)
        await killProject(cleanupPage, projectId)
        await cleanupContext.close()
      }
    }
  })
})
