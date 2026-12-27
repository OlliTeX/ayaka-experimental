/**
 * z9-duplicate-file.test.e2e.ts — board Z9 (TODO-6aac5d0d, PR #134):
 * file-tree Duplicate action + Copy path i18n audit.
 *
 * BUGS FOUND BY THIS AUDIT (both fixed in the Z-round commit):
 *  1. The file-tree item menu had LOST the Duplicate entry during the
 *     file-tree restructure: `util/duplicate-file.ts` and the toast
 *     generators survived, but `file-tree-item-menu-items.tsx` no longer
 *     imported/called duplicateFile (the old feature tree wired it).
 *  2. The `duplicate` i18n key was missing from
 *     frontend/extracted-translations.json{,.seed} (the webpack
 *     translations-loader builds the client bundle from THAT key list), so
 *     t('duplicate') rendered the raw key; and `copy_path` had an empty
 *     value in en.json, rendering an empty menu item.
 *
 * Regression legs:
 *  T1: the item context menu shows a TRANSLATED "Duplicate" entry and a
 *      translated "Copy path" entry (no raw keys, no empty labels).
 *  T2: activating Duplicate creates `<base>-1<ext>` in the same folder
 *      (toast "Created …" + tree node).
 *  T3: a second activation derives `<base>-2<ext>` (collision handling).
 */
import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { api, killProject } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

const B = 'http://127.0.0.1:7420'

let PID = ''
let PAGE: any = null

test.describe('Z9 file duplicate', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(600_000)

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await api(p, 'POST', '/project/new', { projectName: 'e2e-z9-duplicate' })
    PID = String((await r.json())?.project_id || '')
    PAGE = p // kept alive for afterAll cleanup (killProject needs a page)
  })

  test.afterAll(async () => {
    if (PID && PAGE) await killProject(PAGE, PID).catch(() => {})
    PAGE = null
  })

  test('T1-T3: Duplicate menu entry is translated, works, and derives names', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    await p.locator('.cm-content').first().waitFor({ timeout: 60_000 })
    await p.waitForTimeout(3_000)

    const node = p.locator('text="main.tex"').last()
    await node.waitFor({ timeout: 30_000 })
    await node.click({ button: 'right' })
    await p.waitForTimeout(1_500)

    // T1: translated entries, not raw keys
    await expect(
      p.locator('text="Duplicate"').first(),
      'menu must show the translated Duplicate entry'
    ).toBeVisible({ timeout: 15_000 })
    await expect(
      p.locator('text="Copy path"').first(),
      'menu must show the translated Copy path entry'
    ).toBeVisible({ timeout: 15_000 })
    const bodyText = await p.locator('body').innerText()
    expect(bodyText).not.toMatch(/^duplicate$/m)

    // T2: first duplicate -> main-1.tex
    const dupItem = p.locator('[role="menuitem"]:has-text("Duplicate"), li:has-text("Duplicate")').last()
    await dupItem.click({ timeout: 10_000 })
    await p.waitForTimeout(6_000)
    let body = await p.locator('body').innerText()
    expect(body).toMatch(/Created/)
    expect(body).toMatch(/main-1/)

    // close any toast/menu residue, then reopen the menu on main.tex
    await p.keyboard.press('Escape').catch(() => {})
    await p.waitForTimeout(1_000)
    await node.click({ button: 'right' })
    await p.waitForTimeout(1_000)

    // T3: second duplicate -> main-2.tex (collision-derived name)
    const dupItem2 = p.locator('[role="menuitem"]:has-text("Duplicate"), li:has-text("Duplicate")').last()
    await dupItem2.click({ timeout: 10_000 })
    await p.waitForTimeout(6_000)
    body = await p.locator('body').innerText()
    expect(body).toMatch(/main-2/)
    await c.close()
  })
})