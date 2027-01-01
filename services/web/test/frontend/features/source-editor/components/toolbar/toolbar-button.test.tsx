import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ToolbarButton } from '@/features/source-editor/components/toolbar/toolbar-button'
import { InsertListDropdown } from '@/features/source-editor/components/toolbar/insert-list-dropdown'
import { CodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'

describe('ToolbarButton', function () {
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

  it('labels the button and links its shortcut description', function () {
    render(
      <CodeMirrorViewContext.Provider value={view}>
        <ToolbarButton
          id="bold"
          label="Bold"
          icon="format_bold"
          shortcut="⌘B"
        />
      </CodeMirrorViewContext.Provider>
    )

    const button = screen.getByRole('button', { name: 'Bold' })
    expect(button.getAttribute('aria-label')).to.equal('Bold')
    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).to.not.equal(null)
    expect(document.getElementById(descriptionId!)?.textContent).to.not.equal(
      ''
    )
    expect(button.querySelector('.visually-hidden')).to.equal(null)
  })

  it('labels the insert-list menu items through their tooltips', function () {
    render(
      <CodeMirrorViewContext.Provider value={view}>
        <InsertListDropdown />
      </CodeMirrorViewContext.Provider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Insert list' }))

    const bullet = screen.getByRole('button', { name: 'Bulleted list' })
    expect(bullet.getAttribute('aria-label')).to.equal('Bulleted list')
    const numbered = screen.getByRole('button', { name: 'Numbered list' })
    expect(numbered.getAttribute('aria-label')).to.equal('Numbered list')
  })

  it('can leave focus in place after running a command', function () {
    const command = sinon.spy()
    const focus = sinon.spy(view, 'focus')
    render(
      <CodeMirrorViewContext.Provider value={view}>
        <ToolbarButton
          id="bold"
          label="Bold"
          icon="format_bold"
          command={command}
          focusEditorAfterCommand={false}
        />
      </CodeMirrorViewContext.Provider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Bold' }))

    expect(command).to.have.been.calledOnce
    expect(focus).not.to.have.been.called
  })
})
