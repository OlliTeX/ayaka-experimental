import { expect } from 'chai'
import {
  ChangeSpec,
  EditorState,
  Extension,
  Transaction,
  TransactionSpec,
} from '@codemirror/state'
import { closeBrackets, insertBracket } from '@codemirror/autocomplete'
import { history, undo } from '@codemirror/commands'
import {
  AddCommentOperation,
  Range,
  StringFileData,
  TextOperation,
  TrackingProps,
} from '@overleaf/editor-core'
import {
  historyOT,
  rangesState,
  setTrackChangesUserId,
  submitPanelOperation,
} from '@/features/source-editor/extensions/history-ot'
import { filterCharacters } from '@/features/source-editor/extensions/filter-characters'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import { HistoryOTShareDoc } from '../../../../../types/share-doc'
import { buildRangesFromSnapshot } from '@/features/review-panel/utils/snapshot-ranges'
import { listItemMarker } from '@/features/source-editor/extensions/visual/list-item-marker'

const TIMESTAMP = new Date('2025-01-01T00:00:00.000Z')
const USER_ID = 'user-1'
const OTHER_USER_ID = 'user-2'

// Build a StringFileData with the given tracked changes (snapshot coordinates)
function snapshotWithTrackedChanges(
  text: string,
  changes: Array<{
    pos: number
    length: number
    type: 'insert' | 'delete'
    userId?: string
  }>
) {
  return StringFileData.fromRaw({
    content: text,
    trackedChanges: changes.map(({ pos, length, type, userId }) => ({
      range: { pos, length },
      tracking: {
        type,
        userId: userId ?? USER_ID,
        ts: TIMESTAMP.toISOString(),
      },
    })),
  })
}

// A StringFileData carrying the given tracked ranges, in snapshot coordinates.
// Tracked-deleted characters stay in the snapshot, which is longer than the
// visible document.
function snapshotWithTracking(
  text: string,
  ranges: Array<{
    pos: number
    length: number
    type: 'insert' | 'delete'
    userId?: string
  }> = []
) {
  const snapshot = new StringFileData(text)
  if (ranges.length > 0) {
    const op = new TextOperation()
    let cursor = 0
    for (const { pos, length, type, userId = USER_ID } of ranges) {
      if (pos > cursor) {
        op.retain(pos - cursor)
      }
      op.retain(length, {
        tracking: new TrackingProps(type, userId, TIMESTAMP),
      })
      cursor = pos + length
    }
    if (cursor < text.length) {
      op.retain(text.length - cursor)
    }
    snapshot.edit(op)
  }
  return snapshot
}

function snapshotWithTrackedDeletes(
  text: string,
  trackedDeleteRanges: Array<{ pos: number; length: number }> = []
) {
  return snapshotWithTracking(
    text,
    trackedDeleteRanges.map(range => ({ ...range, type: 'delete' as const }))
  )
}

// The scan ops of a submitted operation, with tracking reduced to its type so
// expectations do not have to carry a live timestamp.
function scanOps(op: TextOperation) {
  return (op.toJSON().textOperation as any[]).map(scanOp =>
    typeof scanOp === 'number' || typeof scanOp === 'string'
      ? scanOp
      : 'r' in scanOp
        ? { r: scanOp.r, tracking: scanOp.tracking?.type }
        : { i: scanOp.i, tracking: scanOp.tracking?.type }
  )
}

// Mock a DocumentContainer around a snapshot that captures submitted ops. The
// same share doc backs both `historyOTShareDoc` and `doc._doc`, as in
// production. `submitOp` applies each op to the snapshot the way production
// does, so an op with the wrong base length throws here instead of silently
// passing — that is what makes the base-length assertions meaningful.
function setup(
  snapshot: StringFileData,
  {
    trackChangesEnabled = true,
    userId = USER_ID,
    extensions = [],
  }: {
    trackChangesEnabled?: boolean
    userId?: string
    extensions?: Extension[]
  } = {}
) {
  const submitted: TextOperation[] = []
  const errors: Error[] = []
  const shareDoc = {
    snapshot,
    submitOp: (ops: TextOperation[]) => {
      for (const op of ops) {
        snapshot.edit(op)
      }
      submitted.push(...ops)
    },
    emit: (event: string, error: Error) => {
      if (event === 'error') errors.push(error)
    },
  }
  const currentDoc = {
    historyOTShareDoc: shareDoc,
    doc: { _doc: shareDoc },
  } as unknown as DocumentContainer

  let state = EditorState.create({
    doc: snapshot.getContent({ filterTrackedDeletes: true }),
    extensions: [historyOT(currentDoc), extensions],
  })
  if (trackChangesEnabled) {
    state = state.update(setTrackChangesUserId(userId)).state
  }
  return {
    submitted,
    errors,
    shareDoc: shareDoc as unknown as HistoryOTShareDoc,
    edit(spec: TransactionSpec) {
      state = state.update(spec).state
    },
    // Run the real closeBrackets handler for a typed bracket, as the extension
    // does for user input, rather than hand-writing the transaction it builds.
    typeBracket(bracket: string) {
      const tr = insertBracket(state, bracket)
      if (tr == null) {
        throw new Error(`closeBrackets did not handle "${bracket}"`)
      }
      state = tr.state
    },
    undo() {
      undo({
        state,
        dispatch: tr => {
          state = tr.state
        },
      })
    },
    getState() {
      return state
    },
  }
}

const trackedSummary = (snapshot: StringFileData) =>
  snapshot
    .getTrackedChanges()
    .toRaw()
    .map(
      ({ range, tracking }) =>
        `${tracking.type}:${tracking.userId}@${range.pos}+${range.length}`
    )

describe('historyOT rangesState', function () {
  it('applies a tracked delete covering a commented range without crashing', function () {
    const snapshot = snapshotWithTrackedDeletes('one two three')
    new AddCommentOperation('c1', [new Range(4, 3)]).apply(snapshot)
    const { edit, getState } = setup(snapshot)

    // tracked-delete "two ": the comment's range is fully hidden, so no mark
    edit({ changes: { from: 4, to: 8 } })

    expect(getState().doc.toString()).to.equal('one three')
    const { decorations } = getState().field(rangesState)
    // the tracked-delete widget only — no empty comment mark
    expect(decorations.size).to.equal(1)
  })

  it('marks a tracked insert where it is after typing in front of it, with a filter that reads the new state', function () {
    const snapshot = snapshotWithTracking('abc\nBreak', [
      { pos: 3, length: 6, type: 'insert', userId: OTHER_USER_ID },
    ])
    const { edit, getState } = setup(snapshot, {
      trackChangesEnabled: false,
      extensions: [listItemMarker],
    })

    edit({ changes: { from: 3, insert: 'X' }, selection: { anchor: 4 } })

    const marks: [number, number][] = []
    getState()
      .field(rangesState)
      .decorations.between(0, getState().doc.length, (from, to) => {
        marks.push([from, to])
      })
    expect(marks).to.deep.equal([[4, 10]])
  })
})

describe('historyOT updateSender', function () {
  describe('when the transaction does not change the document', function () {
    it('should not submit an operation', function () {
      const { submitted, edit } = setup(
        snapshotWithTrackedDeletes('Hello world')
      )

      // A selection-only transaction: no document change.
      edit({ selection: { anchor: 2, head: 5 } })

      expect(submitted).to.have.length(0)
    })
  })

  describe('when the transaction is a remote change', function () {
    it('should not submit an operation', function () {
      const { submitted, edit } = setup(
        snapshotWithTrackedDeletes('Hello world')
      )

      // A change that originated remotely is annotated as such; the sender must
      // not echo it back as an outgoing operation.
      edit({
        changes: { from: 0, insert: 'remote text ' },
        annotations: Transaction.remote.of(true),
      })

      expect(submitted).to.have.length(0)
    })
  })

  describe('when the review panel submits an op itself', function () {
    it('applies it to the editor without submitting it again', function () {
      const { submitted, shareDoc, edit, getState } = setup(
        snapshotWithTrackedDeletes('Hello world')
      )
      const op = new TextOperation()
      op.insert('restored text ')
      op.retain(11)

      submitPanelOperation({ state: getState(), dispatch: edit }, shareDoc, op)

      expect(getState().doc.toString()).to.equal('restored text Hello world')
      expect(submitted).to.have.length(1)
    })
  })

  describe('when transaction filters rewrite the transaction', function () {
    // CodeMirror runs the extenders again on a transaction rebuilt from a spec
    const specFilter = EditorState.transactionFilter.of(tr => [tr, {}])
    const appendXFilter = EditorState.transactionFilter.of(tr =>
      tr.docChanged
        ? [
            tr,
            {
              changes: { from: tr.newDoc.length, insert: 'x' },
              sequential: true,
            },
          ]
        : tr
    )

    it('submits the filtered edit once', function () {
      const snapshot = new StringFileData('')
      const { submitted, errors, edit } = setup(snapshot, {
        trackChangesEnabled: false,
        extensions: [filterCharacters()],
      })

      edit({ changes: { from: 0, insert: 'a𝑥b' } })

      expect(errors).to.have.length(0)
      expect(submitted).to.have.length(1)
      expect(snapshot.getContent()).to.equal('a��b')
    })

    it('submits once when a filter that changes the edit runs before a spec filter', function () {
      const snapshot = new StringFileData('')
      const { submitted, errors, edit, getState } = setup(snapshot, {
        trackChangesEnabled: false,
        // filters run in reverse order of registration
        extensions: [specFilter, appendXFilter],
      })

      edit({ changes: { from: 0, insert: 'a' } })

      expect(errors).to.have.length(0)
      expect(submitted).to.have.length(1)
      expect(getState().doc.toString()).to.equal('ax')
      expect(snapshot.getContent()).to.equal('ax')
    })

    it('reports an error when a filter changes the edit after a spec filter has run', function () {
      const snapshot = new StringFileData('')
      const { submitted, errors, edit, getState } = setup(snapshot, {
        trackChangesEnabled: false,
        extensions: [appendXFilter, specFilter],
      })

      edit({ changes: { from: 0, insert: 'a' } })

      expect(submitted).to.have.length(1)
      expect(errors).not.to.be.empty
      for (const error of errors) {
        expect(error.message).to.equal(
          'transaction changed after its op was submitted'
        )
      }
      expect(getState().doc.toString()).to.equal('ax')
      expect(snapshot.getContent()).to.equal('a')
    })
  })

  describe('with no tracked changes in the document', function () {
    describe('and tracked changes disabled', function () {
      it('should submit a plain insertion', function () {
        const { submitted, edit } = setup(
          snapshotWithTrackedDeletes('Hello world'),
          { trackChangesEnabled: false }
        )

        edit({ changes: { from: 11, insert: '!!!' } })

        expect(submitted).to.have.length(1)
        const op = submitted[0]
        expect(op.baseLength).to.equal(11)
        expect(op.targetLength).to.equal(14)
        expect(op.toJSON().textOperation).to.deep.equal([11, '!!!'])
      })

      it('should submit a plain deletion', function () {
        const { submitted, edit } = setup(
          snapshotWithTrackedDeletes('Hello world'),
          { trackChangesEnabled: false }
        )

        // Remove "Hello " from the start.
        edit({ changes: { from: 0, to: 6 } })

        expect(submitted).to.have.length(1)
        const op = submitted[0]
        expect(op.baseLength).to.equal(11)
        expect(op.targetLength).to.equal(5)
        expect(op.toJSON().textOperation).to.deep.equal([-6, 5])
      })
    })

    describe('and tracked changes enabled', function () {
      it('should submit the insertion as a tracked insert', function () {
        const { submitted, edit } = setup(
          snapshotWithTrackedDeletes('Hello world')
        )

        edit({ changes: { from: 11, insert: '!!!' } })

        expect(submitted).to.have.length(1)
        const op = submitted[0]
        expect(op.baseLength).to.equal(11)
        expect(op.targetLength).to.equal(14)
        const [retain, insert] = op.toJSON().textOperation as any[]
        expect(retain).to.equal(11)
        expect(insert.i).to.equal('!!!')
        expect(insert.tracking).to.include({ type: 'insert', userId: USER_ID })
      })

      it('should submit the deletion as a tracked retain that keeps the snapshot length', function () {
        const { submitted, edit } = setup(
          snapshotWithTrackedDeletes('Hello world')
        )

        // Removing "Hello " while tracking must not shrink the snapshot: the
        // characters are retained and marked as a tracked delete instead.
        edit({ changes: { from: 0, to: 6 } })

        expect(submitted).to.have.length(1)
        const op = submitted[0]
        expect(op.baseLength).to.equal(11)
        expect(op.targetLength).to.equal(11)
        const [tracked, retain] = op.toJSON().textOperation as any[]
        expect(tracked.r).to.equal(6)
        expect(tracked.tracking).to.include({ type: 'delete', userId: USER_ID })
        expect(retain).to.equal(5)
      })
    })
  })

  describe('with a tracked delete at the end of the document', function () {
    // "Hello world" with the trailing "world" tracked-deleted: the visible
    // CodeMirror document is "Hello " (6 chars) while the snapshot is still 11.
    const trailingDelete = () =>
      snapshotWithTrackedDeletes('Hello world', [{ pos: 6, length: 5 }])

    it('should base the operation on the full snapshot length, not the visible length', function () {
      const { submitted, edit } = setup(trailingDelete())

      // Type at the visible end of the document.
      edit({ changes: { from: 6, insert: 'there' } })

      expect(submitted).to.have.length(1)
      const op = submitted[0]
      // A base length of 6 (the visible length) would be rejected by
      // TextOperation.apply against the 11-char snapshot.
      expect(op.baseLength).to.equal(11)
      expect(op.targetLength).to.equal(16)
    })

    it('should keep applying cleanly across consecutive edits', function () {
      const { submitted, edit } = setup(trailingDelete())

      // Three separate insertions at the growing visible end. submitOp applies
      // each op to the snapshot, so an under-counted base length would throw
      // ApplyError on the offending edit.
      edit({ changes: { from: 6, insert: 'foo' } })
      edit({ changes: { from: 9, insert: 'bar' } })
      edit({ changes: { from: 12, insert: 'baz' } })

      expect(submitted).to.have.length(3)
      expect(submitted.map(op => op.baseLength)).to.deep.equal([11, 14, 17])
      expect(submitted.map(op => op.targetLength)).to.deep.equal([14, 17, 20])
    })

    it('should base the operation correctly even when the current user is not tracking changes', function () {
      // Tracked deletes can already be in the snapshot from an earlier session
      // while the current user has tracking off; the base length must still
      // account for them.
      const { submitted, edit } = setup(trailingDelete(), {
        trackChangesEnabled: false,
      })

      edit({ changes: { from: 6, insert: 'ABC' } })

      expect(submitted).to.have.length(1)
      const op = submitted[0]
      expect(op.baseLength).to.equal(11)
      expect(op.targetLength).to.equal(14)
      // Plain insert (no tracking) because the current user is not tracking.
      expect(op.toJSON().textOperation).to.deep.equal([6, 'ABC', 5])
    })
  })

  describe('with tracked deletes spread across the document', function () {
    it('should include every tracked delete in the operation base length', function () {
      // "aaa bbb ccc" with the middle and last words tracked-deleted: visible
      // "aaa  " (5 chars) over an 11-char snapshot, 6 chars deleted in two runs.
      const snapshot = snapshotWithTrackedDeletes('aaa bbb ccc', [
        { pos: 4, length: 3 },
        { pos: 8, length: 3 },
      ])
      expect(snapshot.getContent({ filterTrackedDeletes: true })).to.equal(
        'aaa  '
      )

      const { submitted, edit } = setup(snapshot)

      edit({ changes: { from: 5, insert: 'END' } })

      expect(submitted).to.have.length(1)
      const op = submitted[0]
      // 5 visible + 6 deleted = 11, not the toSnapshot under-count.
      expect(op.baseLength).to.equal(11)
      expect(op.targetLength).to.equal(14)
    })
  })
  describe('when the user deletes text they have just inserted', function () {
    // ShareJS does the same in applyDeleteToChanges, where an overlapping
    // insert and delete cancel out.
    it('should remove the insertion rather than marking it deleted', function () {
      const snapshot = new StringFileData('\\section{Intro}')
      const { submitted, edit } = setup(snapshot)

      // Typing a character and taking it back again with backspace.
      edit({ changes: { from: 15, insert: 's' } })
      expect(snapshot.getContent()).to.equal('\\section{Intro}s')

      edit({ changes: { from: 15, to: 16 } })

      expect(submitted[1].toJSON().textOperation).to.deep.equal([15, -1])
      expect(snapshot.getContent()).to.equal('\\section{Intro}')
      expect(snapshot.getTrackedChanges().asSorted()).to.have.length(0)
    })

    // "\\section{Intro}" with "Intro" marked as this user's tracked insertion.
    const withOwnInsert = (userId = USER_ID) =>
      snapshotWithTracking('\\section{Intro}', [
        { pos: 9, length: 5, type: 'insert', userId },
      ])

    it('should remove only the part of the insertion that is deleted', function () {
      const { submitted, edit } = setup(withOwnInsert())

      edit({ changes: { from: 10, to: 13 } })

      expect(scanOps(submitted[0])).to.deep.equal([10, -3, 2])
    })

    it("should remove another user's insertion outright", function () {
      const { submitted, edit } = setup(withOwnInsert('user-2'))

      edit({ changes: { from: 9, to: 14 } })

      expect(scanOps(submitted[0])).to.deep.equal([9, -5, 1])
    })

    it('should split a deletion that starts in accepted text', function () {
      const { submitted, edit } = setup(withOwnInsert())

      // "{Intro": an accepted brace followed by the insertion.
      edit({ changes: { from: 8, to: 14 } })

      expect(scanOps(submitted[0])).to.deep.equal([
        8,
        { r: 1, tracking: 'delete' },
        -5,
        1,
      ])
    })

    it('should split a deletion that ends in accepted text', function () {
      const { submitted, edit } = setup(withOwnInsert())

      // "Intro}": the insertion followed by an accepted brace.
      edit({ changes: { from: 9, to: 15 } })

      expect(scanOps(submitted[0])).to.deep.equal([
        9,
        -5,
        { r: 1, tracking: 'delete' },
      ])
    })

    it('should split a deletion that is surrounded by accepted text', function () {
      const { submitted, edit } = setup(withOwnInsert())

      // "{Intro}": accepted braces on both sides of the insertion.
      edit({ changes: { from: 8, to: 15 } })

      expect(scanOps(submitted[0])).to.deep.equal([
        8,
        { r: 1, tracking: 'delete' },
        -5,
        { r: 1, tracking: 'delete' },
      ])
    })

    it('should handle several insertions separated by accepted text', function () {
      const snapshot = snapshotWithTracking('\\section{Intro}', [
        { pos: 1, length: 3, type: 'insert' },
        { pos: 9, length: 5, type: 'insert' },
      ])
      const { submitted, edit } = setup(snapshot)

      edit({ changes: { from: 1, to: 14 } })

      expect(scanOps(submitted[0])).to.deep.equal([
        1,
        -3,
        { r: 5, tracking: 'delete' },
        -5,
        1,
      ])
    })

    it('should map positions past an earlier tracked delete', function () {
      const snapshot = snapshotWithTracking('\\section{Intro}', [
        { pos: 1, length: 3, type: 'delete' },
        { pos: 9, length: 5, type: 'insert' },
      ])
      const { submitted, edit } = setup(snapshot)

      // "Intro" sits at 9 in the snapshot but at 6 in the visible document.
      edit({ changes: { from: 6, to: 11 } })

      expect(scanOps(submitted[0])).to.deep.equal([9, -5, 1])
    })

    it('should remove the insertion when the user is not tracking changes', function () {
      const { submitted, edit } = setup(withOwnInsert(), {
        trackChangesEnabled: false,
      })

      edit({ changes: { from: 9, to: 14 } })

      expect(scanOps(submitted[0])).to.deep.equal([9, -5, 1])
    })

    // How this arises: overtyping the auto-inserted closing brace, which
    // closeBrackets does as a replace with an identical brace rather than a
    // cursor move.
    it('should not record an overtyped auto-closed bracket as a tracked delete', function () {
      const snapshot = new StringFileData('\\section')
      const { edit, typeBracket, getState } = setup(snapshot, {
        extensions: [closeBrackets()],
      })

      edit({ selection: { anchor: 8 } })

      typeBracket('{')
      expect(getState().doc.toString()).to.equal('\\section{}')

      edit({ changes: { from: 9, insert: 'Intro' }, selection: { anchor: 14 } })
      expect(getState().doc.toString()).to.equal('\\section{Intro}')

      // Typing the closing brace leaves the document as it already was.
      typeBracket('}')
      expect(getState().doc.toString()).to.equal('\\section{Intro}')

      expect(snapshot.getContent()).to.equal('\\section{Intro}')
      // One insertion covering "{Intro}": the overtyped bracket joined it
      expect(trackedSummary(snapshot)).to.deep.equal([`insert:${USER_ID}@8+7`])
    })
  })

  describe('when the document size exceeds maxDocLength', function () {
    beforeEach(function () {
      window.metaAttributesCache.set('ol-maxDocLength', 20)
    })

    it('should block an insertion that pushes targetLength over the limit', function () {
      // 15-char doc, limit is 20. Inserting 6 chars → targetLength 21 ≥ 20.
      const { submitted, errors, edit } = setup(
        snapshotWithTrackedDeletes('Hello world 123')
      )

      edit({ changes: { from: 15, insert: '!!!!!!' } })

      expect(submitted).to.have.length(0)
      expect(errors).to.have.length(1)
      expect(errors[0].message).to.include('maxDocLength')
    })

    it('should block an edit whose targetLength exactly equals the limit', function () {
      // 15-char doc, limit is 20. Inserting 5 chars → targetLength 20 ≥ 20.
      const { submitted, errors, edit } = setup(
        snapshotWithTrackedDeletes('Hello world 123')
      )

      edit({ changes: { from: 15, insert: '!!!!!' } })

      expect(submitted).to.have.length(0)
      expect(errors).to.have.length(1)
      expect(errors[0].message).to.include('maxDocLength')
    })

    it('should block a tracked replace that crosses the limit via newly tracked-deleted text', function () {
      // "abcdefghijklmnopqrs" is 19 chars. Replace "s" (pos 18..19) with "XY":
      // the tracked delete retains "s", the tracked insert adds "XY" →
      // targetLength = 19 + 2 = 21 ≥ 20.
      const { submitted, errors, edit } = setup(
        snapshotWithTrackedDeletes('abcdefghijklmnopqrs')
      )

      edit({ changes: { from: 18, to: 19, insert: 'XY' } })

      expect(submitted).to.have.length(0)
      expect(errors).to.have.length(1)
      expect(errors[0].message).to.include('maxDocLength')
    })

    it('should block when existing tracked deletes plus a new edit exceed the limit', function () {
      // "Hello world!!!!!" (16 chars) with "!!!!!" (5 chars) tracked-deleted:
      // visible = "Hello world" (11 chars), stored = 16.
      // Inserting 5 chars → targetLength = 16 + 5 = 21 ≥ 20.
      const { submitted, errors, edit } = setup(
        snapshotWithTrackedDeletes('Hello world!!!!!', [{ pos: 11, length: 5 }])
      )

      edit({ changes: { from: 11, insert: 'ABCDE' } })

      expect(submitted).to.have.length(0)
      expect(errors).to.have.length(1)
      expect(errors[0].message).to.include('maxDocLength')
    })

    it('should allow an edit that keeps targetLength under the limit', function () {
      // 11-char doc + 3 chars inserted → targetLength 14, under the limit of 20.
      const { submitted, errors, edit } = setup(
        snapshotWithTrackedDeletes('Hello world')
      )

      edit({ changes: { from: 11, insert: '!!!' } })

      expect(submitted).to.have.length(1)
      expect(errors).to.have.length(0)
    })
  })

  describe('editing around existing tracked changes', function () {
    // "abcxyzdef" with "xyz" tracked-deleted: visible "abcdef"
    const withDeletion = () =>
      snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete' },
      ])
    // "abcQUUXdef" with "QUUX" tracked-inserted
    const withInsertion = () =>
      snapshotWithTrackedChanges('abcQUUXdef', [
        { pos: 3, length: 4, type: 'insert' },
      ])

    it('keeps a tracked deletion when deleting the character after it (tracking off)', function () {
      const snapshot = withDeletion()
      const { submitted, edit } = setup(snapshot, {
        trackChangesEnabled: false,
      })

      // Delete key with the cursor before the strikethrough
      edit({ changes: { from: 3, to: 4 } })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([6, -1, 2])
      expect(snapshot.getContent()).to.equal('abcxyzef')
      expect(trackedSummary(snapshot)).to.deep.equal(['delete:user-1@3+3'])
    })

    it('takes over a tracked deletion when deleting across it (tracking on, other user)', function () {
      const snapshot = withDeletion()
      const { submitted, edit } = setup(snapshot, { userId: OTHER_USER_ID })

      edit({ changes: { from: 2, to: 4 } })

      const [, deletion] = submitted[0].toJSON().textOperation as any[]
      expect(deletion).to.deep.include({ r: 5 })
      expect(deletion.tracking).to.include({
        type: 'delete',
        userId: OTHER_USER_ID,
      })
      expect(trackedSummary(snapshot)).to.deep.equal(['delete:user-2@2+5'])
    })

    it('removes an own tracked insertion instead of tracking a deletion', function () {
      const snapshot = withInsertion()
      const { submitted, edit } = setup(snapshot)

      edit({ changes: { from: 3, to: 7 } })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([3, -4, 3])
      expect(snapshot.getContent()).to.equal('abcdef')
      expect(trackedSummary(snapshot)).to.deep.equal([])
    })

    it("removes another user's tracked insertion too", function () {
      const snapshot = withInsertion()
      const { submitted, edit } = setup(snapshot, { userId: OTHER_USER_ID })

      edit({ changes: { from: 4, to: 6 } })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([4, -2, 4])
      expect(trackedSummary(snapshot)).to.deep.equal(['insert:user-1@3+2'])
    })
  })

  // Expected behaviour is what a ShareJS project does for the same edit.
  describe('editing around a tracked delete', function () {
    const AUTHOR = 'author'
    const OTHER_USER = 'other-user'

    // "beta" is the author's tracked delete, so the editor shows "alpha  gamma"
    const withBeta = () =>
      snapshotWithTrackedChanges('alpha beta gamma', [
        { pos: 6, length: 4, type: 'delete', userId: AUTHOR },
      ])

    // What the review panel lists, in document order
    const panelCards = (snapshot: StringFileData) =>
      buildRangesFromSnapshot(snapshot, 'doc').changes.map(
        ({ op, metadata }) =>
          'd' in op
            ? `${metadata?.user_id} deleted "${op.d}"`
            : `${metadata?.user_id} inserted "${'i' in op ? op.i : ''}"`
      )

    const visibleText = (snapshot: StringFileData) =>
      snapshot.getContent({ filterTrackedDeletes: true })

    // Track changes off leaves the author's deletion alone, edit and undo alike
    const DELETION_UNTOUCHED = ['author deleted "beta"']

    const VISIBLE_TEXT_BEFORE_EDIT = 'alpha  gamma'

    type CardsByEditor = { byAuthor: string[]; byOtherUser: string[] }

    type EditAroundTrackedDelete = {
      edit: ChangeSpec
      visibleTextAfterEdit: string
      panelCardsAfterEdit: CardsByEditor
      panelCardsAfterUndo: CardsByEditor
    }

    // [ ] is the selection, | the cursor and ~beta~ the tracked delete. Undo
    // re-inserts text that doesn't match the start of the deletion.
    const EDITS_AROUND_TRACKED_DELETE = {
      'deleting "a " just before the tracked delete of "beta"': {
        // alph[a ]~beta~ gamma
        edit: { from: 4, to: 6 },
        visibleTextAfterEdit: 'alph gamma',
        panelCardsAfterEdit: {
          byAuthor: ['author deleted "a beta"'],
          byOtherUser: ['other-user deleted "a beta"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author deleted "beta"'],
          // Stays the other user's: the edit took the deletion over
          byOtherUser: ['other-user deleted "beta"'],
        },
      },
      'deleting " g" just after the tracked delete of "beta"': {
        // alpha ~beta~[ g]amma
        edit: { from: 6, to: 8 },
        visibleTextAfterEdit: 'alpha amma',
        panelCardsAfterEdit: {
          byAuthor: ['author deleted "beta g"'],
          byOtherUser: ['other-user deleted "beta g"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author inserted " g"', 'author deleted "beta g"'],
          byOtherUser: [
            'other-user inserted " g"',
            'other-user deleted "beta g"',
          ],
        },
      },
      'deleting "a  g" across the tracked delete of "beta"': {
        // alph[a ~beta~ g]amma
        edit: { from: 4, to: 8 },
        visibleTextAfterEdit: 'alphamma',
        panelCardsAfterEdit: {
          byAuthor: ['author deleted "a beta g"'],
          byOtherUser: ['other-user deleted "a beta g"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author inserted "a  g"', 'author deleted "a beta g"'],
          byOtherUser: [
            'other-user inserted "a  g"',
            'other-user deleted "a beta g"',
          ],
        },
      },
      'backspacing the space before the tracked delete of "beta"': {
        // alpha[ ]~beta~ gamma
        edit: { from: 5, to: 6 },
        visibleTextAfterEdit: 'alpha gamma',
        panelCardsAfterEdit: {
          byAuthor: ['author deleted " beta"'],
          byOtherUser: ['other-user deleted " beta"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author deleted "beta"'],
          // Stays the other user's: the edit took the deletion over
          byOtherUser: ['other-user deleted "beta"'],
        },
      },
      'forward-deleting the space after the tracked delete of "beta"': {
        // alpha ~beta~[ ]gamma
        edit: { from: 6, to: 7 },
        visibleTextAfterEdit: 'alpha gamma',
        panelCardsAfterEdit: {
          byAuthor: ['author deleted "beta "'],
          byOtherUser: ['other-user deleted "beta "'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author inserted " "', 'author deleted "beta "'],
          byOtherUser: [
            'other-user inserted " "',
            'other-user deleted "beta "',
          ],
        },
      },
      'typing "b" at the tracked delete of "beta"': {
        // alpha |~beta~ gamma: typing lands before the tracked delete
        edit: { from: 6, insert: 'b' },
        visibleTextAfterEdit: 'alpha b gamma',
        panelCardsAfterEdit: {
          byAuthor: ['author inserted "b"', 'author deleted "beta"'],
          byOtherUser: ['other-user inserted "b"', 'author deleted "beta"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author deleted "beta"'],
          // Undoing the typing hands the deletion to the other user
          byOtherUser: ['other-user deleted "beta"'],
        },
      },
      'typing "a" at the tracked delete of "beta"': {
        // alpha |~beta~ gamma: typing lands before the tracked delete
        edit: { from: 6, insert: 'a' },
        visibleTextAfterEdit: 'alpha a gamma',
        panelCardsAfterEdit: {
          byAuthor: ['author inserted "a"', 'author deleted "beta"'],
          byOtherUser: ['other-user inserted "a"', 'author deleted "beta"'],
        },
        panelCardsAfterUndo: {
          byAuthor: ['author deleted "beta"'],
          // Undoing the typing hands the deletion to the other user
          byOtherUser: ['other-user deleted "beta"'],
        },
      },
    } satisfies Record<string, EditAroundTrackedDelete>

    for (const [name, row] of Object.entries(EDITS_AROUND_TRACKED_DELETE)) {
      describe(name, function () {
        const editModes = [
          {
            label: 'with track changes off',
            options: { trackChangesEnabled: false },
            panelCardsAfterEdit: DELETION_UNTOUCHED,
            panelCardsAfterUndo: DELETION_UNTOUCHED,
          },
          {
            label: 'by the author, with track changes on',
            options: { userId: AUTHOR },
            panelCardsAfterEdit: row.panelCardsAfterEdit.byAuthor,
            panelCardsAfterUndo: row.panelCardsAfterUndo.byAuthor,
          },
          {
            label: 'by another user, with track changes on',
            options: { userId: OTHER_USER },
            panelCardsAfterEdit: row.panelCardsAfterEdit.byOtherUser,
            panelCardsAfterUndo: row.panelCardsAfterUndo.byOtherUser,
          },
        ]

        for (const mode of editModes) {
          it(mode.label, function () {
            const snapshot = withBeta()
            const { edit, errors } = setup(snapshot, mode.options)

            edit({ changes: row.edit })

            expect(errors).to.have.length(0)
            expect(visibleText(snapshot)).to.equal(row.visibleTextAfterEdit)
            expect(panelCards(snapshot)).to.deep.equal(mode.panelCardsAfterEdit)
          })

          it(`${mode.label}, then undone`, function () {
            const snapshot = withBeta()
            const { edit, undo, errors } = setup(snapshot, {
              ...mode.options,
              extensions: [history()],
            })

            edit({ changes: row.edit })
            undo()

            expect(errors).to.have.length(0)
            expect(visibleText(snapshot)).to.equal(VISIBLE_TEXT_BEFORE_EDIT)
            expect(panelCards(snapshot)).to.deep.equal(mode.panelCardsAfterUndo)
          })
        }
      })
    }

    // The fixture has no undo history, so the undo is built by hand
    describe("undoing the author's deletion of beta after another user has edited around it", function () {
      it('restores only "beta" when another user\'s delete of " g" has merged into the deletion', function () {
        const snapshot = withBeta()

        // alpha ~beta~[ g]amma
        setup(snapshot, { userId: OTHER_USER }).edit({
          changes: { from: 6, to: 8 },
        })
        expect(panelCards(snapshot)).to.deep.equal([
          'other-user deleted "beta g"',
        ])

        const { edit, errors } = setup(snapshot, { userId: AUTHOR })

        edit({
          changes: { from: 6, insert: 'beta' },
          annotations: Transaction.userEvent.of('undo'),
        })

        expect(errors).to.have.length(0)
        expect(visibleText(snapshot)).to.equal('alpha betaamma')
        expect(panelCards(snapshot)).to.deep.equal(['other-user deleted " g"'])
      })
    })
  })

  describe('undoing', function () {
    it('restores an own tracked deletion instead of re-inserting the text', function () {
      const snapshot = snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete' },
      ])
      const { submitted, edit } = setup(snapshot)

      edit({
        changes: { from: 3, insert: 'xyz' },
        annotations: Transaction.userEvent.of('undo'),
      })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([
        3,
        { r: 3, tracking: { type: 'none' } },
        3,
      ])
      expect(snapshot.getContent()).to.equal('abcxyzdef')
      expect(trackedSummary(snapshot)).to.deep.equal([])
    })

    it('restores a tracked deletion with tracking off', function () {
      const snapshot = snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete' },
      ])
      const { submitted, edit } = setup(snapshot, {
        trackChangesEnabled: false,
      })

      edit({
        changes: { from: 3, insert: 'xyz' },
        annotations: Transaction.userEvent.of('undo'),
      })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([
        3,
        { r: 3, tracking: { type: 'none' } },
        3,
      ])
      expect(trackedSummary(snapshot)).to.deep.equal([])
    })

    it("restores another user's tracked deletion", function () {
      const snapshot = snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete', userId: OTHER_USER_ID },
      ])
      const { submitted, edit } = setup(snapshot)

      edit({
        changes: { from: 3, insert: 'xyz' },
        annotations: Transaction.userEvent.of('undo'),
      })

      expect(submitted[0].toJSON().textOperation).to.deep.equal([
        3,
        { r: 3, tracking: { type: 'none' } },
        3,
      ])
      expect(snapshot.getContent()).to.equal('abcxyzdef')
      expect(trackedSummary(snapshot)).to.deep.equal([])
    })

    it('does not restore a deletion on redo', function () {
      const snapshot = snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete' },
      ])
      const { submitted, edit } = setup(snapshot)

      edit({
        changes: { from: 3, insert: 'xyz' },
        annotations: Transaction.userEvent.of('redo'),
      })

      const [, insert] = submitted[0].toJSON().textOperation as any[]
      expect(insert.i).to.equal('xyz')
    })

    it('undoes a tracked deletion made in the editor cleanly', function () {
      const snapshot = new StringFileData('abcxyzdef')
      const { submitted, edit, undo, getState } = setup(snapshot, {
        extensions: [history()],
      })

      edit({ changes: { from: 3, to: 6 } })
      expect(trackedSummary(snapshot)).to.deep.equal(['delete:user-1@3+3'])
      expect(getState().doc.toString()).to.equal('abcdef')

      undo()

      expect(getState().doc.toString()).to.equal('abcxyzdef')
      expect(snapshot.getContent()).to.equal('abcxyzdef')
      expect(trackedSummary(snapshot)).to.deep.equal([])
      expect(submitted[1].toJSON().textOperation).to.deep.equal([
        3,
        { r: 3, tracking: { type: 'none' } },
        3,
      ])
    })

    it('leaves a comment inside the restored text attached', function () {
      const snapshot = snapshotWithTrackedChanges('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete' },
      ])
      new AddCommentOperation('c1', [new Range(3, 3)]).apply(snapshot)
      const { submitted, edit, getState } = setup(snapshot)

      edit({
        changes: { from: 3, insert: 'xyz' },
        annotations: Transaction.userEvent.of('undo'),
      })

      // only the text operation: the comment never detached
      expect(submitted).to.have.length(1)
      expect(getState().field(rangesState).decorations.size).to.equal(1)
    })
  })
})
