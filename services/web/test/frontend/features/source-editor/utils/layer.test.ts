import { expect } from 'chai'
import { EditorSelection, EditorState } from '@codemirror/state'
import { BlockType, Direction } from '@codemirror/view'
import { rectangleMarkerForRange } from '../../../../../frontend/js/features/source-editor/utils/layer'

function invertedCoordinateView() {
  const rect = { left: 0, right: 100, top: 0, bottom: 20 }
  return {
    state: EditorState.create({ doc: 'abc' }),
    viewport: { from: 0, to: 3 },
    textDirection: Direction.LTR,
    contentDOM: {
      getBoundingClientRect: () => rect,
      querySelector: () => null,
    },
    scrollDOM: {
      getBoundingClientRect: () => rect,
      clientWidth: 100,
      scrollLeft: 0,
      scrollTop: 0,
    },
    defaultLineHeight: 10,
    lineWrapping: false,
    coordsAtPos(pos: number) {
      return pos === 0
        ? { left: 80, right: 90, top: 0, bottom: 10 }
        : { left: 10, right: 20, top: 0, bottom: 10 }
    },
    lineBlockAt() {
      return { type: BlockType.Text, from: 0, to: 3, top: 0, bottom: 20 }
    },
    visibleRanges: [{ from: 0, to: 3 }],
    bidiSpans() {
      return [{ from: 0, to: 3, dir: Direction.LTR }]
    },
  } as any
}

describe('source editor layer rectangles', function () {
  it('clamps an inverted horizontal range to zero width', function () {
    const markers = rectangleMarkerForRange(
      invertedCoordinateView(),
      'selection',
      EditorSelection.range(0, 1)
    )

    expect(markers).to.have.length(1)
    expect(markers[0].width).to.equal(0)
  })
})
