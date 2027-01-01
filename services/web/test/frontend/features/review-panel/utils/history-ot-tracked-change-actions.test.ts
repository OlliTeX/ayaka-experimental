import { expect } from 'chai'
import { EditorState, Transaction, TransactionSpec } from '@codemirror/state'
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
  setTrackChangesUserId,
} from '@/features/source-editor/extensions/history-ot'
import {
  acceptTrackedChanges,
  rejectTrackedChanges,
} from '@/features/review-panel/utils/history-ot-tracked-change-actions'
import { buildRangesFromSnapshot } from '@/features/review-panel/utils/snapshot-ranges'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import { HistoryOTShareDoc } from '../../../../../types/share-doc'

const USER_ID = 'user-1'
const OTHER_USER_ID = 'user-2'
const TIMESTAMP = new Date('2025-01-01T00:00:00.000Z')

// An editor on `snapshot` with the history-OT extension and an undo history;
// submitted ops are applied to the snapshot as in production.
function setup(snapshot: StringFileData) {
  const submitted: TextOperation[] = []
  const shareDoc = {
    snapshot,
    submitOp: (ops: TextOperation[]) => {
      for (const op of ops) {
        snapshot.edit(op)
      }
      submitted.push(...ops)
    },
    emit: () => {},
  }
  const currentDoc = {
    historyOTShareDoc: shareDoc,
    doc: { _doc: shareDoc },
  } as unknown as DocumentContainer

  let state = EditorState.create({
    doc: snapshot.getContent({ filterTrackedDeletes: true }),
    extensions: [historyOT(currentDoc), history()],
  })
  state = state.update(setTrackChangesUserId(USER_ID)).state

  return {
    submitted,
    shareDoc: shareDoc as unknown as HistoryOTShareDoc,
    view: {
      get state() {
        return state
      },
      dispatch(spec: TransactionSpec) {
        state = state.update(spec).state
      },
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

// `one two three` with `two ` tracked as deleted by USER_ID
const snapshotWithTrackedDelete = () => {
  const snapshot = new StringFileData('one two three')
  const op = new TextOperation()
  op.retain(4)
  op.retain(4, {
    tracking: new TrackingProps('delete', USER_ID, TIMESTAMP),
  })
  op.retain(5)
  snapshot.edit(op)
  return snapshot
}

// `one two three` with `two ` tracked as inserted by `userId`
const snapshotWithTrackedInsert = (userId = USER_ID) => {
  const snapshot = new StringFileData('one two three')
  const op = new TextOperation()
  op.retain(4)
  op.retain(4, {
    tracking: new TrackingProps('insert', userId, TIMESTAMP),
  })
  op.retain(5)
  snapshot.edit(op)
  return snapshot
}

describe('rejectTrackedChanges', function () {
  it('lets the user undo a rejected deletion', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { submitted, shareDoc, view, undo, getState } = setup(snapshot)
    expect(getState().doc.toString()).to.equal('one three')

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    rejectTrackedChanges(view, shareDoc, changes)

    expect(getState().doc.toString()).to.equal('one two three')
    expect(trackedSummary(snapshot)).to.deep.equal([])

    undo()

    // the undo deletes the restored text again, as a tracked deletion
    expect(getState().doc.toString()).to.equal('one three')
    expect(submitted).to.have.length(2)
    expect(trackedSummary(snapshot)).to.deep.equal(['delete:user-1@4+4'])
  })

  it('lets the user undo a rejected insertion, re-added as their own', function () {
    const snapshot = snapshotWithTrackedInsert(OTHER_USER_ID)
    const { submitted, shareDoc, view, undo, getState } = setup(snapshot)

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    rejectTrackedChanges(view, shareDoc, changes)

    expect(getState().doc.toString()).to.equal('one three')
    expect(trackedSummary(snapshot)).to.deep.equal([])

    undo()

    // ShareJS parity: the undo is a plain edit, so the text returns as a
    // tracked insertion by the undoing user, not the original author
    expect(getState().doc.toString()).to.equal('one two three')
    expect(submitted).to.have.length(2)
    expect(trackedSummary(snapshot)).to.deep.equal([`insert:${USER_ID}@4+4`])
  })

  it('re-attaches a comment on a rejected insertion when the reject is undone', function () {
    const snapshot = snapshotWithTrackedInsert(OTHER_USER_ID)
    new AddCommentOperation('c1', [new Range(4, 4)]).apply(snapshot)
    const { submitted, shareDoc, view, undo, getState } = setup(snapshot)

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    rejectTrackedChanges(view, shareDoc, changes)

    expect(getState().doc.toString()).to.equal('one three')
    expect(snapshot.getComments().getComment('c1')?.isEmpty()).to.be.true

    undo()

    expect(getState().doc.toString()).to.equal('one two three')
    expect(
      snapshot
        .getComments()
        .getComment('c1')
        ?.ranges.map(range => [range.pos, range.length])
    ).to.deep.equal([[4, 4]])
    // reject, then the undo's text op and comment re-attachment in one update
    expect(submitted).to.have.length(3)
  })

  it('reports how many changes it applied', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { shareDoc, view } = setup(snapshot)

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')

    expect(rejectTrackedChanges(view, shareDoc, changes)).to.equal(1)
  })

  it('applies nothing when the change has already gone', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { submitted, shareDoc, view } = setup(snapshot)
    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')

    // a collaborator accepts the deletion before the click lands
    const accept = new TextOperation()
    accept.retain(4)
    accept.remove(4)
    accept.retain(5)
    snapshot.edit(accept)

    expect(rejectTrackedChanges(view, shareDoc, changes)).to.equal(0)
    expect(submitted).to.have.length(0)
  })

  it('applies a change once when two entries resolve to it', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { submitted, shareDoc, view } = setup(snapshot)
    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')

    // two entries describing the same still-current change
    expect(
      rejectTrackedChanges(view, shareDoc, [...changes, ...changes])
    ).to.equal(1)
    expect(submitted).to.have.length(1)
  })

  it('applies nothing when twins race a concurrent resolve', function () {
    // twin `two ` insertions: same tracking and text
    const snapshot = new StringFileData('one two three two four')
    const op = new TextOperation()
    op.retain(4)
    op.retain(4, { tracking: new TrackingProps('insert', USER_ID, TIMESTAMP) })
    op.retain(6)
    op.retain(4, { tracking: new TrackingProps('insert', USER_ID, TIMESTAMP) })
    op.retain(4)
    snapshot.edit(op)

    const { submitted, shareDoc, view, getState } = setup(snapshot)
    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    expect(changes).to.have.length(2)
    expect(
      changes.map(change => change.snapshotReference?.identifiableByText)
    ).to.deep.equal([false, false])

    // a collaborator rejects the first before the panel repaints
    const reject = new TextOperation()
    reject.retain(4)
    reject.remove(4)
    reject.retain(14)
    snapshot.edit(reject)
    view.dispatch({
      changes: { from: 4, to: 8 },
      annotations: Transaction.remote.of(true),
    })

    expect(rejectTrackedChanges(view, shareDoc, changes)).to.equal(0)
    expect(submitted).to.have.length(0)
    expect(getState().doc.toString()).to.equal('one three two four')
  })
})

describe('acceptTrackedChanges', function () {
  it('accepts an insertion without changing the editor text', function () {
    const snapshot = snapshotWithTrackedInsert()
    const { submitted, shareDoc, view, getState } = setup(snapshot)

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')

    expect(acceptTrackedChanges(view, shareDoc, changes)).to.equal(1)

    expect(getState().doc.toString()).to.equal('one two three')
    expect(snapshot.getContent()).to.equal('one two three')
    expect(trackedSummary(snapshot)).to.deep.equal([])
    expect(submitted).to.have.length(1)
  })

  it('accepts a deletion by removing its text from the snapshot only', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { shareDoc, view, getState } = setup(snapshot)
    expect(getState().doc.toString()).to.equal('one three')

    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    acceptTrackedChanges(view, shareDoc, changes)

    expect(getState().doc.toString()).to.equal('one three')
    expect(snapshot.getContent()).to.equal('one three')
    expect(trackedSummary(snapshot)).to.deep.equal([])
  })

  it('records nothing to undo', function () {
    const snapshot = snapshotWithTrackedDelete()
    const { submitted, shareDoc, view, undo, getState } = setup(snapshot)
    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    acceptTrackedChanges(view, shareDoc, changes)

    undo()

    expect(getState().doc.toString()).to.equal('one three')
    expect(submitted).to.have.length(1)
  })

  it('resolves an insertion and a deletion in one operation', function () {
    // `two ` inserted and `three ` deleted, both by USER_ID
    const snapshot = new StringFileData('one two three four')
    const op = new TextOperation()
    op.retain(4)
    op.retain(4, { tracking: new TrackingProps('insert', USER_ID, TIMESTAMP) })
    op.retain(6, { tracking: new TrackingProps('delete', USER_ID, TIMESTAMP) })
    op.retain(4)
    snapshot.edit(op)

    const { submitted, shareDoc, view, getState } = setup(snapshot)
    const { changes } = buildRangesFromSnapshot(snapshot, 'doc-1')
    expect(changes).to.have.length(2)

    expect(acceptTrackedChanges(view, shareDoc, changes)).to.equal(2)
    expect(submitted).to.have.length(1)
    expect(snapshot.getContent()).to.equal('one two four')
    expect(getState().doc.toString()).to.equal('one two four')
    expect(trackedSummary(snapshot)).to.deep.equal([])
  })
})
