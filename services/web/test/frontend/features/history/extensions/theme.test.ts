import { expect } from 'chai'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  setOptionsTheme,
  theme,
  type Options,
} from '@/features/history/extensions/theme'

const options: Options = {
  fontSize: 12,
  fontFamily: 'monaco',
  lineHeight: 'normal',
  dark: true,
}

describe('history editor theme', function () {
  it('enables the dark theme when requested', function () {
    const state = EditorState.create({
      doc: 'test',
      extensions: theme(options),
    })

    expect(state.facet(EditorView.darkTheme)).to.equal(true)
  })

  it('uses the light theme when dark mode is disabled', function () {
    const state = EditorState.create({
      doc: 'test',
      extensions: theme({ ...options, dark: false }),
    })

    expect(state.facet(EditorView.darkTheme)).to.equal(false)
  })

  it('creates a theme reconfiguration transaction', function () {
    const spec = setOptionsTheme(options)

    expect(spec.effects).to.exist
  })
})
