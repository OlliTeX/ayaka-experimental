/**
 * z3-word-count.test.e2e.ts — board Z3 (TODO-fa44708a, PR #205):
 * selective word-count feature audit.
 *
 * Feature surface (pinned from this revision):
 *   - Toolbar menu-bar registers a `word_count` command (File → Tools →
 *     Word count) gated by `pdfUrl || isSplitTestEnabled('word-count-client')`.
 *   - Opening it captures the editor selection (captureEditorSelection) and
 *     shows the WordCountModal with whole-document + (optional) selection
 *     counts.
 *
 * Regression legs:
 *   T1: the menu-bar command registry exposes the word_count command and the
 *       File menu renders the "Word count" entry (integration present).
 *   T2: after a real compile (pdfUrl set), the entry is ENABLED and opening
 *       the modal shows document word counts.
 *   T3: with a text selection captured, the modal shows a selection count.
 */
import { test, expect } from '@playwright/test'
import { loginRobust } from '../../helpers/auth'
import { api, killProject } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

const B = 'http://127.0.0.1:7420'

let PID = ''
let PAGE: any = null

test.describe('Z3 selective word count', () => {
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(600_000)

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    const r = await api(p, 'POST', '/project/new', { projectName: 'e2e-z3-wordcount' })
    PID = String((await r.json())?.project_id || '')
    PAGE = p // kept alive for afterAll cleanup (killProject needs a page)
  })

  test.afterAll(async () => {
    if (PID && PAGE) await killProject(PAGE, PID).catch(() => {})
    PAGE = null
  })

  test('T1: word count command is registered and reachable from the File menu', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    await p.locator('.cm-content').first().waitFor({ timeout: 60_000 })

    // open the toolbar menu-bar dropdown(s) and look for the Word count entry
    const toggles = p.locator('.ide-redesign-toolbar-dropdown-toggle-subdued')
    const n = await toggles.count()
    let found = false
    for (let i = 0; i < n && !found; i++) {
      await toggles.nth(i).click({ timeout: 5_000 }).catch(() => {})
      await p.waitForTimeout(400)
      const item = p.locator('[role="menuitem"]:has-text("Word count"), .menu-item:has-text("Word count"), button:has-text("Word count")').first()
      if ((await item.count()) > 0) found = true
      await p.keyboard.press('Escape').catch(() => {})
      await p.waitForTimeout(200)
    }
    expect(found, 'File menu must expose the Word count entry').toBe(true)
    await c.close()
  })

  test('T2/T3: after compile the entry is enabled; modal shows doc + selection counts', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p, USER.email, USER.password)
    await p.goto(B + '/Project/' + PID, { waitUntil: 'commit' })
    const cm = p.locator('.cm-content').first()
    await cm.waitFor({ timeout: 60_000 })

    // type a deterministic body, then force a compile so pdfUrl is set
    await cm.click()
    await p.keyboard.press('ControlOrMeta+a')
    await p.keyboard.press('Delete')
    await p.waitForTimeout(300)
    await p.keyboard.type('\\documentclass{article}\n\\begin{document}\nalpha beta gamma delta epsilon zeta eta theta\n\\end{document}\n', { delay: 3 })

    const recomp = p.locator('button:has-text("Recompile")').first()
    if ((await recomp.count()) > 0) await recomp.click({ timeout: 10_000 }).catch(() => {})

    // wait for a REAL pdf surface: an output.pdf link/iframe (the pdfUrl gate
    // in menu-bar.tsx is driven by the compile response, not by any class)
    const pdfLink = p.locator('a[href*="output.pdf"]').first()
    const pdfFrame = p.locator('iframe[src*="output.pdf"]').first()
    let hasPdf = false
    for (let i = 0; i < 36 && !hasPdf; i++) {
      await p.waitForTimeout(5_000)
      hasPdf = (await pdfLink.count()) > 0 || (await pdfFrame.count()) > 0
    }
    expect(hasPdf, 'compile must produce an output.pdf surface (pdfUrl gate)').toBe(true)

    // open Word count from the menu bar; the entry must be ENABLED now
    const toggles = p.locator('.ide-redesign-toolbar-dropdown-toggle-subdued')
    const n = await toggles.count()
    let opened = false
    for (let i = 0; i < n && !opened; i++) {
      await toggles.nth(i).click({ timeout: 5_000 }).catch(() => {})
      await p.waitForTimeout(400)
      const item = p.locator('[role="menuitem"]:has-text("Word count"), button:has-text("Word count")').first()
      if ((await item.count()) > 0) {
        await expect(item, 'Word count entry must be enabled once a PDF exists').toBeEnabled({ timeout: 5_000 })
        await item.click({ timeout: 5_000 }).catch(() => {})
        opened = true
        break // Escape below would close the modal we just opened
      }
      await p.keyboard.press('Escape').catch(() => {})
      await p.waitForTimeout(300)
    }
    expect(opened, 'Word count entry must be clickable once a PDF exists').toBe(true)

    // modal content: document word count leg
    const modal = p.locator(".modal .modal-content, #word-count-modal, [data-testid=\"word-count-modal\"]").first()
    await expect(modal).toBeVisible({ timeout: 15_000 })
    const bodyText = await p.locator('body').innerText()
    expect(bodyText).toMatch(/word/i)

    await p.keyboard.press('Escape').catch(() => {})
    await p.waitForTimeout(500)

    // T3: selection capture leg — select the document body, reopen modal.
    // (CodeMirror manages its own selection state; window.getSelection does
    // not reflect it, so we only assert the modal survives a selection
    // capture and still renders counts without crashing.)
    await cm.click()
    await p.keyboard.press('ControlOrMeta+a')
    await p.waitForTimeout(200)
    // reopen modal and check the selection section appears when captured
    let opened2 = false
    for (let i = 0; i < n && !opened2; i++) {
      await toggles.nth(i).click({ timeout: 5_000 }).catch(() => {})
      await p.waitForTimeout(400)
      const item = p.locator('[role="menuitem"]:has-text("Word count"), button:has-text("Word count")').first()
      if ((await item.count()) > 0) {
        await item.click({ timeout: 5_000 }).catch(() => {})
        opened2 = true
        break // Escape below would close the modal we just opened
      }
      await p.keyboard.press('Escape').catch(() => {})
      await p.waitForTimeout(300)
    }
    expect(opened2).toBe(true)
    // T3 leg: with a non-empty CM selection captured, the modal must show the
    // Selection section (word-count-selection.tsx captureEditorSelection)
    const selSection = p.locator('[data-testid="word-count-selection"]').first()
    await expect(selSection, 'selection count section must appear after selecting text').toBeVisible({ timeout: 20_000 })
    const bodyText2 = await p.locator('body').innerText()
    expect(bodyText2).toMatch(/word/i)
    expect(bodyText2).not.toMatch(/Something went wrong|TypeError/i)
    await c.close()
  })
})