/**
 * z1-clsi-image-fallback.test.e2e.ts — board Z1 (TODO-220cff5a, PR #204):
 * CLSI compile-image fallback audit.
 *
 * FEATURE (old-tree commit b0d61fad98, present in this tree since the 6.4.1
 * adoption): `resolveCompileImageName` (services/web/app/src/util/
 * compileImageName.mjs) — a project's STORED TeX Live image that is missing
 * or no longer in the deployment allowlist falls back to the deployment
 * default (TEX_LIVE_DOCKER_IMAGE / Settings.currentImageName) instead of the
 * clsi rejecting the compile with 'invalid image'. Applied at the four call
 * sites: ClsiManager._finaliseRequest, CompileManager.syncTeX,
 * ExportsHandler, ProjectEditorHandler (initial editor view).
 *
 * AUDIT RESULT 2026-12-26: util file byte-identical to the old-tree commit,
 * all four call sites wired, all three unit-test files present. This spec is
 * the WIRE-level regression pin, deployment-aware:
 *
 *   - deployment WITH an image allowlist (sandboxed compiles configured,
 *     e.g. psintern: ALL_TEX_LIVE_DOCKER_IMAGES + TEX_LIVE_DOCKER_IMAGE):
 *     T2 asserts a stale stored image FALLS BACK — the compile still
 *     produces output.pdf. That is the Z1 feature itself.
 *   - deployment WITHOUT an allowlist (the e2e stack): the util's documented
 *     "no allowlist → trust the stored name" branch applies, so T2 pins the
 *     graceful contract instead: a bogus stored image yields a clean
 *     failure shape (2xx dispatch, status failure, no 5xx/crash), never a
 *     hang or an unhandled error.
 */
import { test, expect } from '@playwright/test'
import { loginRobust, authFetch } from '../../helpers/auth'
import { api, killProject, mongoEval } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

let PID = ''
let PAGE: any = null
let STORED_IMAGE = ''

test.describe('Z1 clsi compile-image fallback', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(900_000)

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await api(p, 'POST', '/project/new', { projectName: 'e2e-z1-image-fallback' })
    PID = String((await r.json())?.project_id || '')
    PAGE = p // kept alive for afterAll cleanup (killProject needs a page)
    // the image a fresh project stores on THIS deployment (empty when the
    // deployment runs no image allowlist)
    STORED_IMAGE = String(
      mongoEval(`db.projects.findOne({_id: ObjectId("${PID}")}).imageName || ''`) || ''
    )
  })

  test.afterAll(async () => {
    if (PID && PAGE) await killProject(PAGE, PID).catch(() => {})
    PAGE = null
  })

  test('T1: baseline compile produces output.pdf', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await authFetch(p.context(), p, 'POST', `/project/${PID}/compile`, {
      rootResourcePath: 'main.tex',
    })
    expect(r.status(), 'baseline compile dispatch must be 2xx').toBeLessThan(300)
    const j: any = await r.json().catch(() => ({}))
    const pdf = (j?.outputFiles || []).find((f: any) => String(f?.path || '') === 'output.pdf')
    expect(pdf, 'baseline compile must produce output.pdf').toBeTruthy()
    await c.close()
  })

  test('T2: stale stored image — fallback with an allowlist, graceful failure without', async ({ browser }) => {
    const allowlistConfigured = STORED_IMAGE !== ''
    mongoEval(
      `db.projects.updateOne({_id: ObjectId("${PID}")}, {$set: {imageName: "e2e-z1-never-offered:rotated-away"}})`
    )
    const cur = String(
      mongoEval(`db.projects.findOne({_id: ObjectId("${PID}")}).imageName || ''`)
    )
    expect(cur, 'mongo write must stick').toBe('e2e-z1-never-offered:rotated-away')

    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await authFetch(p.context(), p, 'POST', `/project/${PID}/compile`, {
      rootResourcePath: 'main.tex',
    })
    expect(r.status(), 'compile dispatch must stay 2xx (never a 5xx)').toBeLessThan(300)
    const j: any = await r.json().catch(() => ({}))
    const pdf = (j?.outputFiles || []).find((f: any) => String(f?.path || '') === 'output.pdf')

    if (allowlistConfigured) {
      // Z1 feature pin: the stale stored image fell back to the deployment
      // default and the compile SUCCEEDED.
      expect(pdf, 'stale image must fall back to the deployment default (output.pdf)').toBeTruthy()
    } else {
      // documented trust-branch: no allowlist → the stored name is trusted →
      // the compile fails, but gracefully (status failure, clean shape).
      expect(j?.status, 'trust-branch compile must report a clean failure').toBe('failure')
    }

    // restore the stored image so the project stays in a sane state
    if (STORED_IMAGE) {
      mongoEval(
        `db.projects.updateOne({_id: ObjectId("${PID}")}, {$set: {imageName: "${STORED_IMAGE}"}})`
      )
    }
    await c.close()
  })
})