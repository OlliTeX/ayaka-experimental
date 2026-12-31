import { expect, describe, it } from 'vitest'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import Range from '../../lib/range.ts'
import AddCommentOperation from '../../lib/operation/add_comment_operation.ts'
import TextOperationBuilder from '../../lib/operation/text_operation_builder.ts'

const A = 'user-a'
const B = 'user-b'
const C = 'user-c'
const TS = new Date('2026-01-01T00:00:00.000Z')
const TS_RAW = TS.toISOString()
const OLD_TS_RAW = new Date('2025-01-01T00:00:00.000Z').toISOString()

const tracking = (
  type: 'insert' | 'delete',
  userId: string,
  ts: string = TS_RAW
) => ({
  type,
  userId,
  ts,
})
const INS_A = tracking('insert', A)
const INS_B = tracking('insert', B)
const DEL_A = tracking('delete', A)
const DEL_B = tracking('delete', B)
const DEL_C = tracking('delete', C)
const CLEAR = { type: 'none' }

const file = (
  content: string,
  changes: Array<[number, number, 'insert' | 'delete', string]>
) =>
  StringFileData.fromRaw({
    content,
    trackedChanges: changes.map(([pos, length, type, userId]) => ({
      range: { pos, length },
      tracking: tracking(type, userId, OLD_TS_RAW),
    })),
  })

// abc xyz(del A) def
const F1 = () => file('abcxyzdef', [[3, 3, 'delete', A]])
// abc QUUX(ins A) def
const F2 = () => file('abcQUUXdef', [[3, 4, 'insert', A]])
// ab CD(ins A) ef gh(del A) ij
const F3 = () =>
  file('abCDefghij', [
    [2, 2, 'insert', A],
    [6, 2, 'delete', A],
  ])
// abc xyz(del A) uv(del B) def
const F4 = () =>
  file('abcxyzuvdef', [
    [3, 3, 'delete', A],
    [6, 2, 'delete', B],
  ])
// abc Q(ins A) xyz(del A) def
const F5 = () =>
  file('abcQxyzdef', [
    [3, 1, 'insert', A],
    [4, 3, 'delete', A],
  ])
// ab c(del A) d xyz(del A) ef
const F6 = () =>
  file('abcdxyzef', [
    [2, 1, 'delete', A],
    [4, 3, 'delete', A],
  ])

function build(
  doc: StringFileData,
  { trackingUserId = A }: { trackingUserId?: string | null },
  edits: (builder: TextOperationBuilder) => void
) {
  const builder = new TextOperationBuilder(doc, {
    trackingUserId,
    timestamp: TS,
  })
  edits(builder)
  const operation = builder.finish()
  doc.edit(operation)
  return {
    op: operation.toJSON().textOperation,
    content: doc.getContent(),
    tracked: doc
      .getTrackedChanges()
      .toRaw()
      .map(
        ({ range, tracking }) =>
          `${tracking.type}:${tracking.userId}@${range.pos}+${range.length}`
      ),
  }
}

describe('TextOperationBuilder', function () {
  describe('deleting around tracked deletions', function () {
    it('keeps a tracked deletion the deletion starts at (tracking off)', function () {
      const result = build(F1(), { trackingUserId: null }, b =>
        b.edit(3, 4, '')
      )
      expect(result.op).to.deep.equal([6, -1, 2])
      expect(result.content).to.equal('abcxyzef')
      expect(result.tracked).to.deep.equal(['delete:user-a@3+3'])
    })

    it('keeps a tracked deletion the deletion spans (tracking off)', function () {
      const result = build(F1(), { trackingUserId: null }, b =>
        b.edit(2, 5, '')
      )
      expect(result.op).to.deep.equal([2, -1, 3, -1, 2])
      expect(result.content).to.equal('abxyzef')
      expect(result.tracked).to.deep.equal(['delete:user-a@2+3'])
    })

    it('takes over a tracked deletion the deletion spans (tracking on)', function () {
      const result = build(F1(), { trackingUserId: B }, b => b.edit(2, 5, ''))
      expect(result.op).to.deep.equal([2, { r: 5, tracking: DEL_B }, 2])
      expect(result.content).to.equal('abcxyzdef')
      expect(result.tracked).to.deep.equal(['delete:user-b@2+5'])
    })

    it('takes over a tracked deletion the deletion starts at (tracking on)', function () {
      const result = build(F1(), { trackingUserId: B }, b => b.edit(3, 4, ''))
      expect(result.op).to.deep.equal([3, { r: 4, tracking: DEL_B }, 2])
      expect(result.tracked).to.deep.equal(['delete:user-b@3+4'])
    })

    it('takes over a tracked deletion the deletion ends against (tracking on)', function () {
      const result = build(F1(), { trackingUserId: B }, b => b.edit(2, 1, ''))
      expect(result.op).to.deep.equal([2, { r: 4, tracking: DEL_B }, 3])
      expect(result.tracked).to.deep.equal(['delete:user-b@2+4'])
    })

    it('keeps a tracked deletion the deletion ends against (tracking off)', function () {
      const result = build(F1(), { trackingUserId: null }, b =>
        b.edit(2, 1, '')
      )
      expect(result.op).to.deep.equal([2, -1, 6])
      expect(result.tracked).to.deep.equal(['delete:user-a@2+3'])
    })

    it('merges with an adjacent own tracked deletion', function () {
      const result = build(F1(), { trackingUserId: A }, b => b.edit(3, 4, ''))
      expect(result.tracked).to.deep.equal(['delete:user-a@3+4'])
    })

    it('takes over tracked deletions the deletion spans and ends against (tracking on)', function () {
      const result = build(F6(), { trackingUserId: B }, b => b.edit(2, 2, ''))
      expect(result.op).to.deep.equal([2, { r: 5, tracking: DEL_B }, 2])
      expect(result.content).to.equal('abcdxyzef')
      expect(result.tracked).to.deep.equal(['delete:user-b@2+5'])
    })

    it('takes over a run of tracked deletions by different users the deletion ends against (tracking on)', function () {
      const result = build(F4(), { trackingUserId: C }, b => b.edit(2, 1, ''))
      expect(result.op).to.deep.equal([2, { r: 6, tracking: DEL_C }, 3])
      expect(result.content).to.equal('abcxyzuvdef')
      expect(result.tracked).to.deep.equal(['delete:user-c@2+6'])
    })

    it('leaves a tracked insertion the deletion ends against alone (tracking on)', function () {
      const result = build(F2(), { trackingUserId: B }, b => b.edit(2, 1, ''))
      expect(result.op).to.deep.equal([2, { r: 1, tracking: DEL_B }, 7])
      expect(result.content).to.equal('abcQUUXdef')
      expect(result.tracked).to.deep.equal([
        'delete:user-b@2+1',
        'insert:user-a@3+4',
      ])
    })

    it('does not take over a tracked deletion the deletion ends short of (tracking on)', function () {
      const result = build(F1(), { trackingUserId: B }, b => b.edit(1, 1, ''))
      expect(result.op).to.deep.equal([1, { r: 1, tracking: DEL_B }, 7])
      expect(result.content).to.equal('abcxyzdef')
      expect(result.tracked).to.deep.equal([
        'delete:user-b@1+1',
        'delete:user-a@3+3',
      ])
    })
  })

  describe('deleting tracked insertions', function () {
    it('removes own inserted text instead of tracking a deletion', function () {
      const result = build(F2(), { trackingUserId: A }, b => b.edit(3, 4, ''))
      expect(result.op).to.deep.equal([3, -4, 3])
      expect(result.content).to.equal('abcdef')
      expect(result.tracked).to.deep.equal([])
    })

    it("removes another user's inserted text too", function () {
      const result = build(F2(), { trackingUserId: B }, b => b.edit(3, 4, ''))
      expect(result.op).to.deep.equal([3, -4, 3])
      expect(result.tracked).to.deep.equal([])
    })

    it('removes inserted text with tracking off', function () {
      const result = build(F2(), { trackingUserId: null }, b =>
        b.edit(4, 2, '')
      )
      expect(result.op).to.deep.equal([4, -2, 4])
      expect(result.tracked).to.deep.equal(['insert:user-a@3+2'])
    })

    it('splits a deletion spanning insertions, deletions and base text (tracking off)', function () {
      // deletes "bCDefgh": b and ef removed, CD (inserted) removed, gh kept
      const result = build(F3(), { trackingUserId: null }, b =>
        b.edit(1, 7, '')
      )
      expect(result.op).to.deep.equal([1, -5, 4])
      expect(result.content).to.equal('aghij')
      expect(result.tracked).to.deep.equal(['delete:user-a@1+2'])
    })

    it('splits a deletion spanning insertions, deletions and base text (tracking on)', function () {
      const result = build(F3(), { trackingUserId: B }, b => b.edit(1, 7, ''))
      expect(result.op).to.deep.equal([
        1,
        { r: 1, tracking: DEL_B },
        -2,
        { r: 4, tracking: DEL_B },
        2,
      ])
      expect(result.content).to.equal('abefghij')
      expect(result.tracked).to.deep.equal(['delete:user-b@1+5'])
    })

    it('replaces inside an own insertion', function () {
      const result = build(F2(), { trackingUserId: A }, b => b.edit(4, 2, 'Z'))
      expect(result.op).to.deep.equal([4, { i: 'Z', tracking: INS_A }, -2, 4])
      expect(result.content).to.equal('abcQZXdef')
      expect(result.tracked).to.deep.equal(['insert:user-a@3+3'])
    })
  })

  describe('inserting', function () {
    it('tracks an insertion', function () {
      const result = build(F1(), { trackingUserId: B }, b => b.edit(0, 0, 'Z'))
      expect(result.op).to.deep.equal([{ i: 'Z', tracking: INS_B }, 9])
    })

    it('inserts plain text with tracking off', function () {
      const result = build(F1(), { trackingUserId: null }, b =>
        b.edit(0, 0, 'Z')
      )
      expect(result.op).to.deep.equal(['Z', 9])
    })

    it("splits another user's insertion", function () {
      const result = build(F2(), { trackingUserId: B }, b => b.edit(5, 0, 'Z'))
      expect(result.tracked).to.deep.equal([
        'insert:user-a@3+2',
        'insert:user-b@5+1',
        'insert:user-a@6+2',
      ])
    })

    it('records the comments the insertion is strictly inside', function () {
      const doc = F1()
      new AddCommentOperation('c1', [new Range(0, 3)]).apply(doc)
      new AddCommentOperation('c2', [new Range(6, 3)]).apply(doc)
      const result = build(doc, { trackingUserId: null }, b => {
        b.edit(1, 0, 'X') // inside c1
        b.edit(3, 0, 'Y') // at the end of c1
        b.edit(6, 0, 'V') // at the start of c2
        b.edit(7, 0, 'W') // inside c2
      })
      expect(result.op).to.deep.equal([
        1,
        { i: 'X', commentIds: ['c1'] },
        2,
        'Y',
        3,
        'V',
        1,
        { i: 'W', commentIds: ['c2'] },
        2,
      ])
    })

    it('returns where the inserted text lands in the new document', function () {
      const doc = new StringFileData('abcdef')
      const builder = new TextOperationBuilder(doc, {
        trackingUserId: null,
        timestamp: TS,
      })
      expect(builder.edit(0, 0, 'ZZ')).to.equal(0)
      expect(builder.edit(3, 1, 'Q')).to.equal(5)
      expect(builder.edit(5, 0, '!')).to.equal(7)
      const operation = builder.finish()
      expect(operation.toJSON().textOperation).to.deep.equal([
        'ZZ',
        3,
        'Q',
        -1,
        1,
        '!',
        1,
      ])
      doc.edit(operation)
      expect(doc.getContent()).to.equal('ZZabcQe!f')
    })
  })

  describe('undoing', function () {
    it('restores an own tracked deletion instead of re-inserting (tracking on)', function () {
      const result = build(F1(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'xyz', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { r: 3, tracking: CLEAR }, 3])
      expect(result.content).to.equal('abcxyzdef')
      expect(result.tracked).to.deep.equal([])
    })

    it('restores an own tracked deletion instead of re-inserting (tracking off)', function () {
      const result = build(F1(), { trackingUserId: null }, b =>
        b.edit(3, 0, 'xyz', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { r: 3, tracking: CLEAR }, 3])
      expect(result.tracked).to.deep.equal([])
    })

    it('restores only the matching prefix of a longer deletion', function () {
      const result = build(F1(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'xy', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { r: 2, tracking: CLEAR }, 4])
      expect(result.tracked).to.deep.equal(['delete:user-a@5+1'])
    })

    it('inserts when the text is longer than the deletion', function () {
      // "d" follows the deletion, so only the length check stops a restore
      const result = build(F1(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'xyzd', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { i: 'xyzd', tracking: INS_A }, 6])
      expect(result.tracked).to.deep.equal([
        'insert:user-a@3+4',
        'delete:user-a@7+3',
      ])
    })

    it('inserts when the text does not match the deletion', function () {
      const result = build(F1(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'abc', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { i: 'abc', tracking: INS_A }, 6])
    })

    it("restores another user's tracked deletion", function () {
      const result = build(F1(), { trackingUserId: B }, b =>
        b.edit(3, 0, 'xyz', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { r: 3, tracking: CLEAR }, 3])
      expect(result.content).to.equal('abcxyzdef')
      expect(result.tracked).to.deep.equal([])
    })

    it('does not restore a tracked insertion the text matches', function () {
      const result = build(F2(), { trackingUserId: B }, b =>
        b.edit(3, 0, 'QU', { undo: true })
      )
      expect(result.op).to.deep.equal([3, { i: 'QU', tracking: INS_B }, 7])
      expect(result.tracked).to.deep.equal([
        'insert:user-b@3+2',
        'insert:user-a@5+4',
      ])
    })

    it('finds the matching deletion in a run of deletions at the same position', function () {
      const byB = build(F4(), { trackingUserId: B }, b =>
        b.edit(3, 0, 'uv', { undo: true })
      )
      expect(byB.op).to.deep.equal([6, { r: 2, tracking: CLEAR }, 3])
      expect(byB.tracked).to.deep.equal(['delete:user-a@3+3'])

      const byA = build(F4(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'xyz', { undo: true })
      )
      expect(byA.op).to.deep.equal([3, { r: 3, tracking: CLEAR }, 5])
      expect(byA.tracked).to.deep.equal(['delete:user-b@6+2'])
    })

    it('undoes a replace by removing the insertion and restoring the deletion', function () {
      const result = build(F5(), { trackingUserId: A }, b =>
        b.edit(3, 1, 'xyz', { undo: true })
      )
      expect(result.op).to.deep.equal([3, -1, { r: 3, tracking: CLEAR }, 3])
      expect(result.content).to.equal('abcxyzdef')
      expect(result.tracked).to.deep.equal([])
    })

    it('undoes a replace spanning an own deletion without touching that deletion', function () {
      const on = build(F6(), { trackingUserId: A }, b =>
        b.edit(2, 2, 'xyz', { undo: true })
      )
      expect(on.op).to.deep.equal([
        3,
        { r: 1, tracking: DEL_A },
        { r: 3, tracking: CLEAR },
        2,
      ])
      expect(on.content).to.equal('abcdxyzef')
      expect(on.tracked).to.deep.equal(['delete:user-a@2+2'])

      const off = build(F6(), { trackingUserId: null }, b =>
        b.edit(2, 2, 'xyz', { undo: true })
      )
      expect(off.op).to.deep.equal([3, -1, { r: 3, tracking: CLEAR }, 2])
      expect(off.content).to.equal('abcxyzef')
      expect(off.tracked).to.deep.equal(['delete:user-a@2+1'])
    })

    it('does not restore deletions unless undoing', function () {
      const result = build(F1(), { trackingUserId: A }, b =>
        b.edit(3, 0, 'xyz')
      )
      expect(result.op).to.deep.equal([3, { i: 'xyz', tracking: INS_A }, 6])
    })
  })

  describe('validation', function () {
    it('rejects edits out of order', function () {
      const builder = new TextOperationBuilder(F1(), {
        trackingUserId: null,
        timestamp: TS,
      })
      builder.edit(5, 0, 'Z')
      expect(() => builder.edit(2, 0, 'Y')).to.throw('Out of order')
    })

    it('rejects a negative length', function () {
      const builder = new TextOperationBuilder(F1(), {
        trackingUserId: null,
        timestamp: TS,
      })
      expect(() => builder.edit(5, -1, '')).to.throw('Negative length')
    })

    // edit() never ends before it starts, so these call the private methods
    it('rejects a deletion that ends before it starts', function () {
      const builder = new TextOperationBuilder(F1(), {
        trackingUserId: null,
        timestamp: TS,
      })
      expect(() =>
        builder['delete'](5, 3, { takeOverDeletionsAs: null })
      ).to.throw('End before start')
    })

    it('rejects an untracked deletion that ends before it starts', function () {
      const builder = new TextOperationBuilder(F1(), {
        trackingUserId: null,
        timestamp: TS,
      })
      expect(() => builder['deleteUntracked'](5, 3)).to.throw(
        'End before start'
      )
    })

    it('builds a no-op without edits', function () {
      const builder = new TextOperationBuilder(F1(), {
        trackingUserId: A,
        timestamp: TS,
      })
      const operation = builder.finish()
      expect(operation.isNoop()).to.be.true
      expect(operation.baseLength).to.equal(9)
    })
  })
})
