import { expect } from 'chai'
import { EditorState, Transaction } from '@codemirror/state'
import {
  cursorHighlights,
  setCursorHighlights,
} from '../../../../../frontend/js/features/source-editor/extensions/cursor-highlights'

describe('CodeMirror cursor highlights extension', function () {
  it('handles a local change after a remote change shortens the document', function () {
    let state = EditorState.create({
      doc: 'abcdef',
      extensions: [cursorHighlights()],
    })

    state = state.update(
      setCursorHighlights([
        {
          cursor: { row: 0, column: 6 },
          colorClassName: 'user-color-0',
          label: 'Collaborator',
        },
      ])
    ).state

    state = state.update({
      changes: { from: 3, to: 6 },
      annotations: [Transaction.remote.of(true)],
    }).state

    expect(
      () => state.update({ changes: { from: 0, insert: 'x' } }).state
    ).not.to.throw()
  })
})
