/**
 * z5-edit-svg.test.e2e.ts — board Z5 (TODO-3cc45e33, PR #132):
 * image-plugin-b / svgeditor module audit.
 *
 * AUDIT RESULT 2026-12-26: the svgeditor module is fully present and wired
 * in the current tree (fileViewButtons slot -> "Edit SVG" button in the file
 * view header; fileTreeContextMenuItems -> SVG->PDF/PNG convert; registered
 * in settings.defaults.js). The only old-vs-current deltas were cosmetic
 * catch-binding lint style (current tree cleaner). No app-code change needed.
 *
 * This spec pins the Z5 feature flow end-to-end:
 *   T1: a .svg file opened in the file view exposes the "Edit SVG" button;
 *       clicking it opens the full-space SVG-Edit modal (same-origin
 *       embed.html iframe), which closes back to the file view.
 * (The .svg file-view rendering itself is pinned by
 * specs/file-view-svg.test.e2e.ts.)
 */
import { test, expect } from '@playwright/test'
import { loginRobust, csrfToken } from '../../helpers/auth'
import { api, mongoEval } from '../../parity/harness'
import { USER } from '../../fixtures/credentials'

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:7420'
const SVG_NAME = 'e2e-z5.svg'
const SVG_BYTES = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">' +
    '<rect width="50" height="50" fill="teal"/>' +
    '<text x="10" y="90" font-size="12">z5</text></svg>',
)

test.describe('Z5 svgeditor Edit-SVG flow', () => {
  test.setTimeout(300_000)
  let pid = ''

  test.beforeAll(async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p as any, USER.email, USER.password)
    const r = await api(p, 'POST', '/project/new', { projectName: 'e2e-z5-svgeditor' })
    expect(r.status()).toBeLessThan(300)
    const j: any = await r.json().catch(() => ({}))
    pid = j?.project_id || j?._id
    expect(pid, 'project id').toMatch(/^[0-9a-f]{24}$/)

    const rfId = (
      (mongoEval(
        `var p = db.projects.findOne({ _id: ObjectId('${pid}') });` +
          ` var rf = (p.rootFolder && p.rootFolder[0]) || {};` +
          ` print(rf._id ? String(rf._id) : '');`,
      ) || '')
        .trim()
        .split('\n')
        .pop() as string
    )
    const rfHex = (rfId.match(/([0-9a-fA-F]{24})/) || [])[1] || rfId
    expect(rfHex, 'rootFolder id').toMatch(/^[0-9a-f]{24}$/)

    const tok = await csrfToken(p)
    const up = await p.request.post(`${BASE}/Project/${pid}/upload?folder_id=${rfHex}`, {
      headers: { 'x-csrf-token': tok },
      multipart: {
        name: SVG_NAME,
        qqfile: { name: SVG_NAME, mimeType: 'image/svg+xml', buffer: SVG_BYTES },
      },
    })
    expect(up.status(), `svg file upload (got ${up.status()})`).toBeLessThan(300)
    await c.close()
  })

  test('T1: the .svg file view offers Edit SVG and opens the editor modal', async ({ browser }) => {
    const c = await browser.newContext()
    const p = await c.newPage()
    await loginRobust(p as any, USER.email, USER.password)
    await p.goto(`${BASE}/Project/${pid}`, { waitUntil: 'load' })
    await p.waitForSelector('[role="treeitem"]', { timeout: 90_000 })
    await p.waitForTimeout(1_500)

    // open the .svg (double-click opens; single click only selects)
    const entry = p.locator(`[role="treeitem"]:has-text("${SVG_NAME}")`).first()
    await expect(entry, 'the .svg file is in the tree').toBeVisible({ timeout: 15_000 })
    await entry.dblclick()
    await p.waitForTimeout(2_500)

    // the "Edit SVG" action sits in the file view header (fileViewButtons slot)
    const editBtn = p.locator('button:has-text("Edit SVG")').first()
    await expect(editBtn, 'Edit SVG button in the file view header').toBeVisible({ timeout: 20_000 })
    await editBtn.click()

    // the full-space SVG-Edit modal opens with the same-origin embed iframe
    const embed = p.locator('iframe[src*="embed.html"]').first()
    await expect(embed, 'SVG-Edit embed iframe mounts in the modal').toBeVisible({ timeout: 30_000 })
    const src = (await embed.getAttribute('src')) || ''
    expect(src, 'embed iframe serves the svgeditor embed document').toContain('/static/svgeditor/embed.html')

    // close the modal (clean canvas -> closes directly, no unsaved guard).
    // The modal chrome owns the close control (onHide <- X / Escape / backdrop).
    await p.keyboard.press('Escape')
    await p.waitForTimeout(1_000)
    await expect(embed, 'modal closed back to the file view').toBeHidden({ timeout: 10_000 })
    await c.close()
  })
})