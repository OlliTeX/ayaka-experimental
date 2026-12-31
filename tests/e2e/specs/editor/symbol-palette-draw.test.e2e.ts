import { test, expect } from '@playwright/test'
import { loginRobust, createBlankProject } from '../../helpers/auth'
import { USER } from '../../fixtures/credentials'
import { killProject } from '../../parity/harness'

test.describe.configure({ mode: 'serial' })

test('symbol palette draws, recognizes, inserts, and clears a symbol', async ({
  page,
}) => {
  let pid: string | undefined
  try {
    await loginRobust(page, USER.email, USER.password)
    pid = await createBlankProject(page)
    await page.goto(`/project/${pid}`, { waitUntil: 'load' })
    await expect(page.locator('.cm-editor').first()).toBeVisible({
      timeout: 90_000,
    })

    const paletteTab = page.locator(
      '[data-rr-ui-event-key="symbol-palette"], [aria-label^="Symbol Palette"]'
    )
    await expect(paletteTab.first()).toBeVisible({ timeout: 30_000 })
    await paletteTab.first().click()
    await expect(page.locator('.symbol-palette')).toBeVisible({
      timeout: 30_000,
    })

    const drawToggle = page.locator('.symbol-palette-draw-toggle')
    await expect(drawToggle).toBeVisible({ timeout: 30_000 })
    await drawToggle.click()
    await expect(drawToggle).toHaveAttribute('aria-pressed', 'true')

    const canvas = page.locator('.symbol-palette-draw-canvas')
    await expect(canvas).toBeVisible({ timeout: 30_000 })
    const box = await canvas.boundingBox()
    expect(box, 'drawing canvas has a pointer target').not.toBeNull()
    if (!box) return

    await page.mouse.move(box.x + 80, box.y + 80)
    await page.mouse.down()
    await page.mouse.move(box.x + 180, box.y + 180, { steps: 8 })
    await page.mouse.up()

    const recognized = page.locator(
      '.symbol-palette-items .symbol-palette-item'
    )
    await expect(recognized.first()).toBeVisible({ timeout: 60_000 })
    expect(await recognized.count()).toBeGreaterThan(0)

    const beforeContent = await page.locator('.cm-content').innerText()
    await recognized.first().click()
    await expect
      .poll(async () => await page.locator('.cm-content').innerText())
      .not.toBe(beforeContent)

    const clear = page.locator('.symbol-palette-draw-clear').first()
    await expect(clear).toBeEnabled({ timeout: 10_000 })
    await clear.click()
    await expect(clear).toBeDisabled({ timeout: 10_000 })
  } finally {
    if (pid) await killProject(page, pid)
  }
})
