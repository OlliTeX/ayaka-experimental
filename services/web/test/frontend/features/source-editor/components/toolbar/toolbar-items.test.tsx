import { expect } from 'chai'
import { fireEvent, render, screen } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { ToolbarItems } from '@/features/source-editor/components/toolbar/toolbar-items'
import {
  CodeMirrorStateContext,
  CodeMirrorViewContext,
} from '@/features/source-editor/components/codemirror-context'
import { EditorProviders } from '../../../../helpers/editor-providers'

describe('ToolbarItems', function () {
  let view: EditorView
  let parent: HTMLDivElement
  let railEvent: CustomEvent | undefined

  const onRailEvent = (event: Event) => {
    railEvent = event as CustomEvent
  }

  beforeEach(function () {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: '' }),
    })
    window.metaAttributesCache.set('ol-symbolPaletteAvailable', true)
    window.metaAttributesCache.set('ol-showAiFeaturesDisabled', true)
    window.addEventListener('ui:select-rail-tab', onRailEvent)
  })

  afterEach(function () {
    window.removeEventListener('ui:select-rail-tab', onRailEvent)
    window.metaAttributesCache.set('ol-symbolPaletteAvailable', false)
    view.destroy()
    parent.remove()
    railEvent = undefined
  })

  it('reads editor state from context and preserves the rail symbol-palette action', function () {
    render(
      <EditorProviders>
        <CodeMirrorStateContext.Provider value={view.state}>
          <CodeMirrorViewContext.Provider value={view}>
            <ToolbarItems
              languageName="latex"
              visual={false}
              listDepth={0}
            />
          </CodeMirrorViewContext.Provider>
        </CodeMirrorStateContext.Provider>
      </EditorProviders>
    )

    const button = screen.getByRole('button', { name: 'Insert symbol' })
    fireEvent.click(button)

    expect(railEvent?.detail).to.deep.equal({
      tab: 'symbol-palette',
      open: true,
    })
  })
})
