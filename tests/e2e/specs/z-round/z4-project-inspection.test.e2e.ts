/**
 * z4-project-inspection.test.e2e.ts — board Z4 (TODO-4fd67725, PR #176):
 * Project Inspection rail window audit.
 *
 * BUG FOUND BY THIS AUDIT (fixed 9ad49677a9+): the module was gated behind
 * `PROJECT_INSPECTION_ENABLED === 'true'` (opt-IN) while nothing in any
 * deployment ever set that env var — and the frontend rail entry additionally
 * hid itself unless `Settings.projectInspection.enable` was exposed. The old
 * feature tree shipped the window unconditionally, so the rail window was
 * MISSING everywhere. The gate is now opt-OUT (default on, `=false` disables),
 * matching the wakatime module pattern.
 *
 * Regression legs:
 *   T1: the editor rail exposes the project-inspection tab and it is visible.
 *   T2: opening the tab renders the pane (entry points list) and the
 *       "Analyze Project" action runs without an unhandled crash surface.
 */
import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { api, killProject } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

const B = 'http://127.0.0.1:7420'

let PID = ''
let PAGE: any = null

test.describe('Z4 project inspection rail window', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(600_000)

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await api(p, 'POST', '/project/new', { projectName: 'e2e-z4-inspection' })
    PID = String((await r.json())?.project_id || '')
    PAGE = p // kept alive for afterAll cleanup (killProject needs a page)
  })

  test.afterAll(async () => {
    if (PID && PAGE) await killProject(PAGE, PID).catch(() => {})
    PAGE = null
  })

  test('T1: the project-inspection rail tab exists and is visible', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    await p.locator('.cm-content').first().waitFor({ timeout: 60_000 })
    await p.waitForTimeout(3_000)
    await expect(
      p.locator('#ide-rail-tabs-tab-project-inspection'),
      'project-inspection rail tab must be present (module default-on)'
    ).toBeVisible({ timeout: 30_000 })
    await c.close()
  })

  test('T2: the pane opens and Analyze Project runs without crashing', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    await p.locator('.cm-content').first().waitFor({ timeout: 60_000 })
    await p.waitForTimeout(3_000)

    const tab = p.locator('#ide-rail-tabs-tab-project-inspection')
    await tab.click({ timeout: 15_000 })
    const pane = p.locator('#ide-rail-tabs-tabpane-project-inspection')
    await expect(pane).toBeVisible({ timeout: 15_000 })
    await expect(pane).toContainText(/Project inspection/i, { timeout: 15_000 })

    const analyze = pane.locator('button:has-text("Analyze")').first()
    if ((await analyze.count()) > 0) {
      await analyze.click({ timeout: 10_000 }).catch(() => {})
      // analysis is async (worker); give it a bounded window, then assert the
      // pane did not collapse into an error boundary
      await p.waitForTimeout(15_000)
      const body = await p.locator('body').innerText()
      expect(body).not.toMatch(/Something went wrong|TypeError/i)
    }
    await c.close()
  })
})