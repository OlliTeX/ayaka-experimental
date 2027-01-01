import { expect } from 'chai'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import browser from '@/features/source-editor/extensions/browser'

function stylesheetText() {
  let css = Array.from(document.querySelectorAll('style'))
    .map(style => style.textContent ?? '')
    .join('\n')
  for (const sheet of Array.from(
    (document as any).adoptedStyleSheets ?? []
  )) {
    for (const rule of Array.from(sheet.cssRules)) {
      css += `\n${rule.cssText}`
    }
  }
  return css
}

describe('drawSelection Firefox theme', function () {
  let view: EditorView | undefined
  let parent: HTMLDivElement | undefined
  let originalGecko: boolean
  let originalGeckoVersion: number
  let drawSelection: typeof import('@/features/source-editor/extensions/draw-selection').drawSelection

  before(async function () {
    this.timeout(10000)
    originalGecko = browser.gecko
    originalGeckoVersion = browser.gecko_version
    browser.gecko = true
    browser.gecko_version = 153
    ;({ drawSelection } = await import(
      '@/features/source-editor/extensions/draw-selection'
    ))
  })

  afterEach(function () {
    view?.destroy()
    parent?.remove()
    view = undefined
    parent = undefined
  })

  after(function () {
    browser.gecko = originalGecko
    browser.gecko_version = originalGeckoVersion
    const modulePath = require.resolve(
      '../../../../../frontend/js/features/source-editor/extensions/draw-selection.ts'
    )
    delete require.cache[modulePath]
  })

  it('uses a nearly transparent selection background on Firefox 153', function () {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: '', extensions: drawSelection() }),
    })

    expect(stylesheetText()).to.include('#ffffff01')
  })
})
