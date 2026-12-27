/**
 * z10-png2pdf-gating.test.e2e.ts — board Z10 (TODO-f61c17ce, PR #150) and
 * Z2 (TODO-644cbcf8, PR #209): png2pdf feature audit.
 *
 * AUDIT RESULT 2026-12-26 (both items, no code change needed):
 *  - Z10 fix (old-tree png2pdf commit 716f41bf69) is present:
 *    ProjectController exposes `canUsePng2Pdf: process.env.ENABLE_PNG2PDF_CONVERSIONS
 *    === 'true'` so the "Optimise images" toggle (optimize-compile-setting.tsx,
 *    gated on getMeta('ol-canUsePng2Pdf')) matches the backend split-test
 *    gating in settings.defaults.js — UI availability can never outrun the
 *    compile-time png2pdf split test again.
 *  - Z2 fixes are present: texlive/2020/LatexMk and the 2023-2026/Slim
 *    LatexMk files are byte-identical to the old-tree commits (fdb_latexmk
 *    PNG regex + the slow-PNG protocol), and the texlive/ Dockerfile tree
 *    + server-ce/Makefile png2pdf targets are integrated (the current
 *    Dockerfiles have since evolved forward: parameterised build-args).
 *
 * This spec pins the Z10 gate at the WIRE level on a deployment WITHOUT
 * ENABLE_PNG2PDF_CONVERSIONS (the e2e stack and psintern today):
 *   T1: meta[name="ol-canUsePng2Pdf"] is gated OFF — per meta.ts's pug
 *       semantics (content=false -> no content attribute; content=true ->
 *       empty content attribute) the attribute must be ABSENT, so
 *       getMeta() resolves falsy and the Optimise-images toggle stays hidden.
 */
import { test, expect } from '@playwright/test'
import { loginRobust, createBlankProject } from '../../helpers/auth'
import { killProject } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

const B = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

let PID = ''
let PAGE: any = null

test.describe('Z10/Z2 png2pdf gating', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(600_000)

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    PID = await createBlankProject(p)
    PAGE = p // kept alive for afterAll cleanup (killProject needs a page)
  })

  test.afterAll(async () => {
    if (PID && PAGE) await killProject(PAGE, PID).catch(() => {})
    PAGE = null
  })

  test('T1: canUsePng2Pdf meta is gated off when ENABLE_PNG2PDF_CONVERSIONS is unset', async ({ browser }) => {
    test.skip(
      process.env.ENABLE_PNG2PDF_CONVERSIONS === 'true',
      'this pin is for deployments WITHOUT png2pdf conversions enabled'
    )
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    await p.locator('.cm-content').first().waitFor({ timeout: 60_000 })
    await p.waitForTimeout(2_000)

    const gatedOff = await p.evaluate(() => {
      const el = document.head.querySelector('meta[name="ol-canUsePng2Pdf"]')
      if (!el) return true // attribute entirely absent → getMeta undefined → falsy
      // meta.ts: boolean → value = hasAttribute('content'); pug renders
      // content=true as an EMPTY content attribute, content=false as none.
      return !(el as HTMLMetaElement).hasAttribute('content')
    })
    expect(
      gatedOff,
      'ol-canUsePng2Pdf must be gated OFF while ENABLE_PNG2PDF_CONVERSIONS is unset (Z10 fix)'
    ).toBe(true)
    await c.close()
  })
})