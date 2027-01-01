import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ToggleSearchButton } from '@/features/source-editor/components/toolbar/toggle-search-button'
import { CodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'

describe('ToggleSearchButton', function () {
  let view: EditorView
  let parent: HTMLDivElement

  beforeEach(function () {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: '' }),
    })
  })

  afterEach(function () {
    sinon.restore()
    view.destroy()
    parent.remove()
  })

  it('forwards the command, shortcut, and focus behavior', function () {
    const command = sinon.spy()
    const focus = sinon.spy(view, 'focus')
    const Toggle = ToggleSearchButton as any
    render(
      <CodeMirrorViewContext.Provider value={view}>
        <Toggle
          command={command}
          active
          shortcut="⌘F"
          focusEditorAfterCommand={false}
          state={view.state}
        />
      </CodeMirrorViewContext.Provider>
    )

    const button = screen.getByRole('button', { name: 'Search file' })
    expect(button.className).to.include('active')
    expect(button.getAttribute('aria-describedby')).to.exist
    fireEvent.click(button)
    expect(command).to.have.been.calledOnce
    expect(focus).not.to.have.been.called
  })
})
