import { expect } from 'chai'
import sinon from 'sinon'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { history, undo } from '@codemirror/commands'
import {
  AddCommentOperation,
  EditFileOperation,
  EditOperation,
  File,
  Operation,
  Range,
  Snapshot,
  StringFileData,
  TextOperation,
} from '@overleaf/editor-core'
import ClearTrackingProps from '@overleaf/editor-core/lib/file_data/clear_tracking_props'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import { HistoryOtDoc } from '@/features/ide-react/editor/history-ot-doc'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import { EditorFacade } from '@/features/source-editor/extensions/realtime'
import {
  historyOT,
  setTrackChangesUserId,
} from '@/features/source-editor/extensions/history-ot'
import {
  acceptTrackedChanges,
  rejectTrackedChanges,
} from '@/features/review-panel/utils/history-ot-tracked-change-actions'
import { buildRangesFromSnapshot } from '@/features/review-panel/utils/snapshot-ranges'

const USER_ID = 'user-1'
const OTHER_USER_ID = 'user-2'
const TIMESTAMP = '2025-01-01T00:00:00.000Z'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

type TrackedRange = {
  pos: number
  length: number
  type: 'insert' | 'delete'
  userId?: string
}

function fileWith(content: string, changes: TrackedRange[] = []) {
  return new File(
    StringFileData.fromRaw({
      content,
      trackedChanges: changes.map(({ pos, length, type, userId }) => ({
        range: { pos, length },
        tracking: { type, userId: userId ?? USER_ID, ts: TIMESTAMP },
      })),
    })
  )
}

const trackedSummary = (snapshot: StringFileData) =>
  snapshot
    .getTrackedChanges()
    .toRaw()
    .map(
      ({ range, tracking }) =>
        `${tracking.type}:${tracking.userId}@${range.pos}+${range.length}`
    )

// The op a reject of a deletion (or accept of an insertion) sends.
function clearTracking(before: number, length: number, after: number) {
  const op = new TextOperation()
  op.retain(before)
  op.retain(length, { tracking: new ClearTrackingProps() })
  op.retain(after)
  return op
}

// The stub project applies submitted ops to the snapshot in place, as the
// real one does.
function setup(
  content: string,
  changes: TrackedRange[] = [],
  { trackChanges = true }: { trackChanges?: boolean } = {}
) {
  const snapshot = new Snapshot()
  snapshot.addFile('main.tex', fileWith(content, changes))
  const submitted: Operation[][] = []
  const project = {
    submit: (operations: Operation[]) => {
      for (const operation of operations) {
        operation.applyTo(snapshot)
      }
      submitted.push(operations)
    },
    flush: () => {},
    getVersion: () => 1,
    hasUnsavedChanges: () => false,
    getOutstandingSince: () => null,
    getPendingSince: () => null,
  }
  const doc = new HistoryOtDoc(
    'main.tex',
    snapshot.getFile('main.tex')!,
    project,
    new EditorWatchdogManager({ onTimeoutHandler: sinon.stub() })
  )
  const errors: unknown[] = []
  doc.on('error', (error: unknown) => errors.push(error))
  let rangesDirty = 0
  doc.on('ranges:dirty', () => {
    rangesDirty += 1
  })

  const currentDoc = {
    historyOTShareDoc: doc,
    doc,
  } as unknown as DocumentContainer
  const view = new EditorView({
    state: EditorState.create({
      doc: doc.getText(),
      extensions: [historyOT(currentDoc), history()],
    }),
  })
  doc.attachToCM6(new EditorFacade(view))
  if (trackChanges) {
    view.dispatch(setTrackChangesUserId(USER_ID))
  }

  // Mirrors HistoryOtDocs.applyChange.
  const applyRemote = (operations: EditOperation[]) => {
    const change = operations.map(operation =>
      Operation.editFile('main.tex', operation)
    )
    const baseState = doc.captureRemoteOpBaseState()
    for (const operation of change) {
      operation.applyTo(snapshot)
    }
    doc.receiveRemoteOperations(change, baseState)
  }

  const submittedTextOps = () =>
    submitted
      .flat()
      .filter(
        (operation): operation is EditFileOperation =>
          operation instanceof EditFileOperation
      )
      .map(operation => operation.getOperation())
      .filter(
        (operation): operation is TextOperation =>
          operation instanceof TextOperation
      )

  return {
    doc,
    view,
    submitted,
    submittedTextOps,
    errors,
    rangesDirty: () => rangesDirty,
    applyRemote,
    undo: () => undo(view),
  }
}

describe('HistoryOtDoc in the editor', function () {
  describe('changes from collaborators', function () {
    it('shows the text again when a collaborator rejects a tracked deletion', async function () {
      const { doc, view, errors, rangesDirty, applyRemote } = setup(
        'abcxyzdef',
        [{ pos: 3, length: 3, type: 'delete', userId: OTHER_USER_ID }]
      )
      expect(view.state.doc.toString()).to.equal('abcdef')

      applyRemote([clearTracking(3, 3, 3)])

      expect(view.state.doc.toString()).to.equal('abcxyzdef')
      expect(doc.getText()).to.equal('abcxyzdef')
      expect(trackedSummary(doc.snapshot)).to.deep.equal([])
      expect(rangesDirty()).to.equal(1)
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('maps a batch of text and comment operations from where the doc stood before it', async function () {
      const { doc, view, errors, applyRemote } = setup('abcxyzdef', [
        { pos: 3, length: 3, type: 'delete', userId: OTHER_USER_ID },
      ])

      const remove = new TextOperation()
      remove.remove(1)
      remove.retain(8)
      applyRemote([
        remove,
        new AddCommentOperation('thread-1', [new Range(0, 2)]),
        clearTracking(2, 3, 3),
      ])

      expect(view.state.doc.toString()).to.equal('bcxyzdef')
      expect(doc.getText()).to.equal('bcxyzdef')
      expect(doc.snapshot.getComments().toRaw()).to.deep.equal([
        { id: 'thread-1', ranges: [{ pos: 0, length: 2 }] },
      ])
      await tick()
      expect(errors).to.deep.equal([])
    })
  })

  describe('accepting and rejecting from the review panel', function () {
    it('rejects a deletion through the doc and lets the user undo it', function () {
      const { doc, view, submitted, rangesDirty, undo } = setup(
        'one two three',
        [{ pos: 4, length: 4, type: 'delete' }]
      )
      const { changes } = buildRangesFromSnapshot(doc.snapshot, 'doc-1')

      expect(rejectTrackedChanges(view, doc, changes)).to.equal(1)

      expect(view.state.doc.toString()).to.equal('one two three')
      expect(trackedSummary(doc.snapshot)).to.deep.equal([])
      expect((submitted[0][0] as EditFileOperation).getPathname()).to.equal(
        'main.tex'
      )
      expect(rangesDirty()).to.equal(1)

      undo()

      expect(view.state.doc.toString()).to.equal('one three')
      expect(trackedSummary(doc.snapshot)).to.deep.equal([
        `delete:${USER_ID}@4+4`,
      ])
      expect(submitted).to.have.length(2)
    })

    it('accepts the change where it now is after a collaborator edited above it', function () {
      const { doc, view, applyRemote } = setup('one two three', [
        { pos: 4, length: 4, type: 'insert', userId: OTHER_USER_ID },
      ])
      const { changes } = buildRangesFromSnapshot(doc.snapshot, 'doc-1')

      const insertAbove = new TextOperation()
      insertAbove.insert('zero ')
      insertAbove.retain(13)
      applyRemote([insertAbove])
      expect(view.state.doc.toString()).to.equal('zero one two three')

      expect(acceptTrackedChanges(view, doc, changes)).to.equal(1)

      expect(trackedSummary(doc.snapshot)).to.deep.equal([])
      expect(doc.snapshot.getContent()).to.equal('zero one two three')
      expect(view.state.doc.toString()).to.equal('zero one two three')
    })
  })
})
