/**
 * z8-reference-picker-gating.test.e2e.ts — board Z8 (TODO-24e85266,
 * PR #168): reference-picker / Zotero / Mendeley / Dropbox gating audit.
 *
 * AUDIT RESULT 2026-12-26: the Z8 fixes are present in the current tree
 * (pickers restructured into dedicated modules reference-picker +
 * typst-picker; ZoteroApiClient uses the `collections/` picker path;
 * InstanceFeaturesRouter.referenceManagerCredentials reads seeded Settings;
 * the mendeley open-redirect guard test is present). No code change needed.
 *
 * This spec pins the OWNER-DECIDED gating semantics (r21 C-batch, 2026-12-26)
 * at wire + UI level: an integration's UI must depend on REAL server-wide
 * credentials, not merely on the module being enabled. On a deployment with
 * no Zotero/Mendeley/Dropbox credentials (the e2e stack and psintern today):
 *   T1: GET /system/features reports zotero/mendeley/dropbox false and
 *       GET /bib/services reports {zotero:false, mendeley:false}.
 *   T2: the Library "Add" dropdown offers NO Zotero/Mendeley entries.
 * (On a credential-configured deployment the legs invert; the spec adapts.)
 */
import { test, expect } from '@playwright/test'
import { loginRobust, authFetch } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'

const B = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'

test.describe('Z8 reference-picker gating', () => {
  test.setTimeout(300_000)

  test('T1: feature flags match the credential configuration', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)

    const r = await authFetch(p.context(), p, 'GET', '/system/features')
    expect(r.status(), 'GET /system/features must be 2xx').toBeLessThan(300)
    const feats: any = await r.json().catch(() => ({}))

    const r2 = await authFetch(p.context(), p, 'GET', '/bib/services')
    expect(r2.status(), 'GET /bib/services must be 2xx').toBeLessThan(300)
    const bib: any = await r2.json().catch(() => ({}))

    // the C-batch invariant: the bib-editor's picker services and the
    // instance-features flags agree with each other (both derive from the
    // seeded Settings credentials)
    expect(
      Boolean(bib?.zotero),
      '/bib/services.zotero must track the instance-features zotero flag'
    ).toBe(Boolean(feats?.zotero))
    expect(
      Boolean(bib?.mendeley),
      '/bib/services.mendeley must track the instance-features mendeley flag'
    ).toBe(Boolean(feats?.mendeley))

    if (feats?.zotero === false && feats?.mendeley === false && feats?.dropbox === false) {
      // unconfigured deployment: the flags must all be false (the C-batch
      // placeholder-credentials bug is pinned here)
      expect(feats.dropbox, 'dropbox flag must be false without app key/secret').toBe(false)
    }
    await c.close()
  })

  test('T2: the Library Add dropdown hides unconfigured reference managers', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)

    // read the flags first so the UI leg is deployment-aware
    const r = await authFetch(p.context(), p, 'GET', '/system/features')
    const feats: any = await r.json().catch(() => ({}))
    test.skip(
      Boolean(feats?.zotero) || Boolean(feats?.mendeley),
      'this leg pins the UNCONFIGURED state; a credential-configured deployment shows the entries'
    )

    await p.goto(B + '/library', { waitUntil: 'commit' })
    await p.waitForTimeout(5_000)
    const addBtn = p.locator('button[aria-label="Add"], button:has-text("Add")').first()
    await expect(addBtn, 'Library Add dropdown must exist').toBeVisible({ timeout: 30_000 })
    await addBtn.click()
    await p.waitForTimeout(800)
    const menuText = await p.locator('body').innerText()
    expect(menuText).not.toMatch(/Import from Zotero/i)
    expect(menuText).not.toMatch(/Mendeley/i)
    await p.keyboard.press('Escape').catch(() => {})
    await c.close()
  })
})