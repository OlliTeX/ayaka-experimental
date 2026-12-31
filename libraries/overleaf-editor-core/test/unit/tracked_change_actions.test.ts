import { expect, describe, it } from 'vitest'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import TrackingProps from '../../lib/file_data/tracking_props.ts'
import Range from '../../lib/range.ts'
import {
  buildAcceptOperation,
  buildRejectOperation,
  findTrackedChanges,
  createTrackedChangeIdGenerator,
  getTrackedChangeReferences,
} from '../../lib/operation/tracked_change_actions.ts'

const TS = '2026-01-01T00:00:00.000Z'
const CLEAR = { type: 'none' }

const ref = (
  tracking: TrackingProps,
  range: Range,
  text: string,
  identifiableByText = true
) => ({
  tracking,
  range,
  text,
  identifiableByText,
})

const find = (
  file: StringFileData,
  tracking: TrackingProps,
  range: Range,
  text: string,
  identifiableByText?: boolean
) =>
  findTrackedChanges(file, [ref(tracking, range, text, identifiableByText)])[0]

/**
 * `abcQUUXxyzdef`: `QUUX` is a tracked insert and `xyz` a tracked delete
 */
function makeFile() {
  return StringFileData.fromRaw({
    content: 'abcQUUXxyzdef',
    trackedChanges: [
      {
        range: { pos: 3, length: 4 },
        tracking: { type: 'insert', userId: 'a', ts: TS },
      },
      {
        range: { pos: 7, length: 3 },
        tracking: { type: 'delete', userId: 'a', ts: TS },
      },
    ],
  })
}

describe('tracked_change_actions', function () {
  describe('createTrackedChangeIdGenerator', function () {
    it('numbers the pieces of one edit and keeps other edits apart', function () {
      const file = StringFileData.fromRaw({
        content: 'aaXbbcc',
        trackedChanges: [
          {
            range: { pos: 0, length: 2 },
            tracking: { type: 'insert', userId: 'a', ts: TS },
          },
          {
            range: { pos: 3, length: 2 },
            tracking: { type: 'insert', userId: 'a', ts: TS },
          },
          {
            range: { pos: 5, length: 2 },
            tracking: { type: 'delete', userId: 'b', ts: TS },
          },
        ],
      })
      const ts = Date.parse(TS)

      const getChangeId = createTrackedChangeIdGenerator()

      expect(
        file
          .getTrackedChanges()
          .asSorted()
          .map(change => getChangeId(change.tracking))
      ).to.deep.equal([
        `change-insert-a-${ts}-0`,
        `change-insert-a-${ts}-1`,
        `change-delete-b-${ts}-0`,
      ])
    })
  })

  describe('buildAcceptOperation', function () {
    it('clears tracking on insertions and removes deletions', function () {
      const file = makeFile()
      const [insert, del] = file.getTrackedChanges().asSorted()
      const op = buildAcceptOperation(file, [insert, del])
      expect(op.toJSON().textOperation).to.deep.equal([
        3,
        { r: 4, tracking: CLEAR },
        -3,
        3,
      ])
      file.edit(op)
      expect(file.getContent()).to.equal('abcQUUXdef')
      expect(file.getTrackedChanges().length).to.equal(0)
    })

    it('accepts a subset of the tracked changes', function () {
      const file = makeFile()
      const [, del] = file.getTrackedChanges().asSorted()
      const op = buildAcceptOperation(file, [del])
      expect(op.toJSON().textOperation).to.deep.equal([7, -3, 3])
      file.edit(op)
      expect(
        file
          .getTrackedChanges()
          .toRaw()
          .map(change => change.tracking.type)
      ).to.deep.equal(['insert'])
    })

    it('sorts the changes by position', function () {
      const file = makeFile()
      const [insert, del] = file.getTrackedChanges().asSorted()
      expect(buildAcceptOperation(file, [del, insert]).toJSON()).to.deep.equal(
        buildAcceptOperation(file, [insert, del]).toJSON()
      )
    })

    it('builds a no-op for no changes', function () {
      const file = makeFile()
      const op = buildAcceptOperation(file, [])
      expect(op.isNoop()).to.be.true
      expect(op.baseLength).to.equal(file.getStringLength())
    })
  })

  describe('buildRejectOperation', function () {
    it('removes insertions and clears tracking on deletions', function () {
      const file = makeFile()
      const [insert, del] = file.getTrackedChanges().asSorted()
      const op = buildRejectOperation(file, [insert, del])
      expect(op.toJSON().textOperation).to.deep.equal([
        3,
        -4,
        { r: 3, tracking: CLEAR },
        3,
      ])
      file.edit(op)
      expect(file.getContent()).to.equal('abcxyzdef')
      expect(file.getTrackedChanges().length).to.equal(0)
    })
  })

  describe('validation', function () {
    it('rejects overlapping changes', function () {
      const file = makeFile()
      const [insert] = file.getTrackedChanges().asSorted()
      expect(() => buildAcceptOperation(file, [insert, insert])).to.throw(
        'overlap'
      )
    })

    it('rejects a change outside the file', function () {
      const file = makeFile()
      const [, del] = file.getTrackedChanges().asSorted()
      const shortFile = StringFileData.fromRaw({ content: 'abc' })
      expect(() => buildAcceptOperation(shortFile, [del])).to.throw('outside')
    })
  })

  describe('findTrackedChanges', function () {
    const DEL_A = new TrackingProps('delete', 'a', new Date(TS))

    /**
     * `abcxyzdefuvwgh`: `xyz` and `uvw` deleted in the same operation, so
     * they share their tracking
     */
    function makeRunFile() {
      return StringFileData.fromRaw({
        content: 'abcxyzdefuvwgh',
        trackedChanges: [
          { range: { pos: 3, length: 3 }, tracking: DEL_A.toRaw() },
          { range: { pos: 9, length: 3 }, tracking: DEL_A.toRaw() },
        ],
      })
    }

    it('finds the change with the same tracking and range', function () {
      const file = makeFile()
      const [, del] = file.getTrackedChanges().asSorted()
      expect(find(file, del.tracking, del.range, 'xyz')).to.equal(del)
    })

    it('picks the exact range between changes that read the same', function () {
      const file = StringFileData.fromRaw({
        content: 'a the b the c',
        trackedChanges: [
          { range: { pos: 2, length: 3 }, tracking: DEL_A.toRaw() },
          { range: { pos: 8, length: 3 }, tracking: DEL_A.toRaw() },
        ],
      })
      const [, second] = file.getTrackedChanges().asSorted()
      expect(find(file, DEL_A, new Range(8, 3), 'the')).to.equal(second)
    })

    it('ignores a change at that range whose text differs', function () {
      // `xyz`@3 was accepted, so `uvw` sits where it used to
      const file = StringFileData.fromRaw({
        content: 'abcuvwdefgh',
        trackedChanges: [
          { range: { pos: 3, length: 3 }, tracking: DEL_A.toRaw() },
        ],
      })
      expect(find(file, DEL_A, new Range(3, 3), 'xyz')).to.be.null
    })

    it('finds a change whose position has moved by its text', function () {
      const file = makeRunFile()
      const [first, second] = file.getTrackedChanges().asSorted()
      // the nearest change to pos 5 is `xyz`@3, but the text says otherwise
      expect(find(file, DEL_A, new Range(5, 3), 'uvw')).to.equal(second)
      expect(find(file, DEL_A, new Range(11, 3), 'xyz')).to.equal(first)
    })

    it('returns null when the change is gone and a sibling shares its tracking', function () {
      // `xyz`@3 was accepted or rejected elsewhere; only `uvw` is left
      const file = StringFileData.fromRaw({
        content: 'abcdefuvwgh',
        trackedChanges: [
          { range: { pos: 6, length: 3 }, tracking: DEL_A.toRaw() },
        ],
      })
      expect(find(file, DEL_A, new Range(3, 3), 'xyz')).to.be.null
    })

    it('returns null when two changes with that tracking read the same', function () {
      const file = StringFileData.fromRaw({
        content: 'a the b the c',
        trackedChanges: [
          { range: { pos: 2, length: 3 }, tracking: DEL_A.toRaw() },
          { range: { pos: 8, length: 3 }, tracking: DEL_A.toRaw() },
        ],
      })
      expect(find(file, DEL_A, new Range(4, 3), 'the')).to.be.null
    })

    it('returns null when no change has that tracking', function () {
      const file = makeFile()
      const [, del] = file.getTrackedChanges().asSorted()
      const other = new TrackingProps('delete', 'b', new Date(TS))
      expect(find(file, other, del.range, 'xyz')).to.be.null
      const later = new TrackingProps('delete', 'a', new Date(2))
      expect(find(file, later, del.range, 'xyz')).to.be.null
    })

    it('resolves several entries at once, in order', function () {
      const file = makeRunFile()
      const [first, second] = file.getTrackedChanges().asSorted()
      expect(
        findTrackedChanges(file, [
          ref(DEL_A, new Range(11, 3), 'xyz'),
          ref(DEL_A, new Range(3, 3), 'gone'),
          ref(DEL_A, new Range(9, 3), 'uvw'),
        ])
      ).to.deep.equal([first, null, second])
    })

    describe('twins: changes sharing tracking and text', function () {
      const INS_A = new TrackingProps('insert', 'a', new Date(TS))

      it('does not resolve a stale reference to its twin once the twin is gone', function () {
        // the first of two twin `QUUX`s was accepted elsewhere
        const file = StringFileData.fromRaw({
          content: 'abcQUUXdefQUUXghi',
          trackedChanges: [
            {
              range: { pos: 10, length: 4 },
              tracking: { type: 'insert', userId: 'a', ts: TS },
            },
          ],
        })
        expect(find(file, INS_A, new Range(3, 4), 'QUUX', false)).to.be.null
      })
    })
  })

  describe('getTrackedChangeReferences', function () {
    it('marks only changes without a twin as identifiable by text', function () {
      const file = StringFileData.fromRaw({
        content: 'abcQUUXxyzdefxyzgh',
        trackedChanges: [
          {
            range: { pos: 3, length: 4 },
            tracking: { type: 'insert', userId: 'a', ts: TS },
          },
          {
            range: { pos: 7, length: 3 },
            tracking: { type: 'delete', userId: 'a', ts: TS },
          },
          {
            range: { pos: 13, length: 3 },
            tracking: { type: 'delete', userId: 'a', ts: TS },
          },
        ],
      })
      expect(
        getTrackedChangeReferences(file).map(({ text, identifiableByText }) => [
          text,
          identifiableByText,
        ])
      ).to.deep.equal([
        ['QUUX', true],
        ['xyz', false],
        ['xyz', false],
      ])
    })
  })
})
