import { expect } from 'chai'
import { EditorState } from '@codemirror/state'
import {
  pastedContent,
  storePastedContent,
} from '../../../../../frontend/js/features/source-editor/extensions/visual/pasted-content'

describe('pasted content state', function () {
  it('clears stored content when only the selection changes', function () {
    let state = EditorState.create({
      doc: 'abc',
      extensions: [pastedContent],
    })
    state = state.update(
      storePastedContent({ latex: 'x', text: 'x' }, false)
    ).state
    expect(state.field(pastedContent)).to.not.equal(null)

    state = state.update({ selection: { anchor: 1 } }).state

    expect(state.field(pastedContent)).to.equal(null)
  })
})
