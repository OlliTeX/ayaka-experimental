import { expect } from 'chai'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { commandTooltip } from '@/features/source-editor/extensions/command-tooltip'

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

describe('command tooltip theme', function () {
  let view: EditorView | undefined
  let parent: HTMLDivElement | undefined

  afterEach(function () {
    view?.destroy()
    parent?.remove()
    view = undefined
    parent = undefined
  })

  it('provides active input border tokens in both editor themes', function () {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: '', extensions: commandTooltip }),
    })

    const css = stylesheetText()
    expect(css).to.include('--input-border-active: var(--border-active)')
    expect(css).to.include('--input-border-active: var(--border-active-dark)')
  })
})
