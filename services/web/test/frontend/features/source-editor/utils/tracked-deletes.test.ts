import { expect } from 'chai'
import { TrackedChangeList } from '@overleaf/editor-core'
import { TrackedDeletes } from '@/features/source-editor/utils/tracked-deletes'

const TS = '2026-01-01T00:00:00.000Z'

const trackedDeletes = (
  ...ranges: Array<{ pos: number; length: number; userId: string }>
) =>
  new TrackedDeletes(
    TrackedChangeList.fromRaw(
      ranges.map(({ pos, length, userId }) => ({
        range: { pos, length },
        tracking: { type: 'delete', userId, ts: TS },
      }))
    )
  )

describe('TrackedDeletes', function () {
  describe('with separate tracked deletes', function () {
    // snapshot "abcxyzdQQef", visible "abcdef"
    const deletes = trackedDeletes(
      { pos: 3, length: 3, userId: 'a' },
      { pos: 7, length: 2, userId: 'b' }
    )

    it('maps visible positions to the snapshot, before any delete at that position', function () {
      expect(deletes.toSnapshot(3)).to.equal(3)
      expect(deletes.toSnapshot(4)).to.equal(7)
      expect(deletes.toSnapshot(5)).to.equal(10)
    })

    it('maps snapshot positions to the visible document', function () {
      expect([6, 7, 9, 10].map(pos => deletes.toCodeMirror(pos))).to.deep.equal(
        [3, 4, 4, 5]
      )
    })

    it('sums the deleted lengths', function () {
      expect(deletes.totalLength).to.equal(5)
    })
  })

  describe('with adjacent tracked deletes by different users', function () {
    // snapshot "abcxyzuvdef", visible "abcdef"
    const deletes = trackedDeletes(
      { pos: 3, length: 3, userId: 'a' },
      { pos: 6, length: 2, userId: 'b' }
    )

    it('maps visible positions past the whole run of deletes', function () {
      expect(deletes.toSnapshot(3)).to.equal(3)
      expect(deletes.toSnapshot(4)).to.equal(9)
      expect(deletes.toSnapshot(5)).to.equal(10)
    })

    it('maps every position inside the run to the same visible position', function () {
      expect(
        [3, 4, 6, 7, 8].map(pos => deletes.toCodeMirror(pos))
      ).to.deep.equal([3, 3, 3, 3, 3])
      expect(deletes.toCodeMirror(9)).to.equal(4)
    })

    it('sums the deleted lengths', function () {
      expect(deletes.totalLength).to.equal(5)
    })
  })
})
