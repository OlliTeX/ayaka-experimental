import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openTypstPickerIfInCite } from '../../../frontend/js/extensions/typst-picker-keybinding.ts'

// The gate signals "open the picker" via window.dispatchEvent(new
// CustomEvent('typst:openPicker', {detail})) — stub window and assert the
// payload (the function's try/catch would otherwise swallow a missing window
// as a plain false).
let dispatchEvent
beforeEach(() => {
  dispatchEvent = vi.fn()
  vi.stubGlobal('window', { dispatchEvent })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

// Phase-6 coverage for the typst-picker module: the @key citation keybinding
// gate. The function decides whether the cursor sits inside an @ref pattern
// in a TYPST document (LaTeX documents must keep the reference-picker's
// Ctrl-Space fallback working). A minimal fake EditorView supplies the
// state surface the function reads.

function fakeView({ kind = 'typst', text = '', head = 0 } = {}) {
  return {
    state: {
      field: () => kind,
      selection: { main: { head } },
      doc: { lineAt: () => ({ from: 0, to: text.length }) },
      sliceDoc: (from, to) => text.slice(from, to),
    },
    dispatch: vi.fn(),
  }
}

describe('openTypstPickerIfInCite', () => {
  it('returns false for non-typst documents (LaTeX keeps its own picker)', () => {
    expect(openTypstPickerIfInCite(fakeView({ kind: 'latex', text: 'see @fig1', head: 5 }))).toBe(false)
  })

  it('returns false when the cursor is not inside an @ref', () => {
    expect(openTypstPickerIfInCite(fakeView({ text: 'plain prose only', head: 3 }))).toBe(false)
  })

  it('opens for a cursor inside an @key reference in a typst document', () => {
    // head lands inside '@knuth1984' (indices 3..13)
    expect(openTypstPickerIfInCite(fakeView({ text: 'as @knuth1984 says', head: 6 }))).toBe(true)
    expect(dispatchEvent).toHaveBeenCalledOnce()
    const event = dispatchEvent.mock.calls[0][0]
    expect(event.type).toBe('typst:openPicker')
    expect(event.detail).toEqual({
      from: 3,
      to: 13,
      insertFrom: 3,
      insertTo: 13,
      selectedKeys: ['knuth1984'],
    })
  })

  it('handles @keys with dots, colons and hyphens', () => {
    expect(openTypstPickerIfInCite(fakeView({ text: '@smith:2020-x', head: 4 }))).toBe(true)
    const event = dispatchEvent.mock.calls[0][0]
    expect(event.detail.selectedKeys).toEqual(['smith:2020-x'])
  })

  it('does not open for a bare @ at end of line', () => {
    // '@' alone is not a valid key (needs a word char after it)
    expect(openTypstPickerIfInCite(fakeView({ text: 'email me@', head: 8 }))).toBe(false)
  })
})
