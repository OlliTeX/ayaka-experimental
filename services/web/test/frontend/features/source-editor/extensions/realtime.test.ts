import sinon from 'sinon'
import { expect } from 'chai'
import { EventEmitter } from 'events'
import { EditorFacade } from '../../../../../frontend/js/features/source-editor/extensions/realtime'
import {
  historyOT,
  rangesState,
} from '../../../../../frontend/js/features/source-editor/extensions/history-ot'
import { EditorView } from '@codemirror/view'
import { EditorState, Transaction } from '@codemirror/state'
import {
  AddCommentOperation,
  EditOperation,
  Range,
  SetCommentStateOperation,
  StringFileData,
  TextOperation,
  TrackingProps,
} from '@overleaf/editor-core'
import { historyOTType } from '../../../../../frontend/js/features/ide-react/editor/share-js-history-ot-type'
import ClearTrackingProps from '@overleaf/editor-core/lib/file_data/clear_tracking_props'

describe('CodeMirror EditorFacade', function () {
  let state: EditorState, view: EditorView
  beforeEach(function () {
    state = EditorState.create()
    view = new EditorView({ state })
  })

  afterEach(function () {
    view.destroy()
  })

  it('should allow us to manipulate the CodeMirror document', function () {
    const editor = new EditorFacade(view)
    const text = 'basic test, nothing more'

    editor.cmInsert(0, text)

    expect(editor.getValue()).to.equal(text)

    editor.cmDelete(0, 'b')

    expect(editor.getValue()).to.equal(text.slice(1))
  })

  it('should allow us to attach change listeners', function () {
    const editor = new EditorFacade(view)
    const listenerA = sinon.stub()
    const listenerB = sinon.stub()

    editor.on('change', listenerA)
    editor.on('change', listenerB)

    expect(listenerA).to.not.have.been.called
    expect(listenerB).to.not.have.been.called

    const magicNumber = Math.random()
    editor.emit('change', magicNumber)

    expect(listenerA).to.have.been.calledWith(magicNumber)
    expect(listenerB).to.have.been.calledWith(magicNumber)
  })

  it('should attach to ShareJs document', function () {
    const editor = new EditorFacade(view)
    const text = 'something nice'
    const shareDoc = {
      on: sinon.stub(),
      getText: sinon.stub().returns(text),
      removeListener: sinon.stub(),
      detach_cm6: undefined,
    }

    editor.cmInsert(0, text)

    // @ts-ignore
    editor.attachShareJs(shareDoc)

    expect(shareDoc.on.callCount).to.equal(2)
    expect(shareDoc.on).to.have.been.calledWith('insert')
    expect(shareDoc.on).to.have.been.calledWith('delete')

    expect(shareDoc.detach_cm6).to.be.a('function')
  })

  it('should not check the content of a doc it was detached from', async function () {
    const editor = new EditorFacade(view)
    const shareDoc = Object.assign(new EventEmitter(), {
      getText: () => 'first doc',
      detach_cm6: undefined as undefined | (() => void),
    })
    const errors: unknown[] = []
    shareDoc.on('error', (error: unknown) => errors.push(error))
    editor.cmInsert(0, 'first doc')

    // @ts-ignore
    editor.attachShareJs(shareDoc)
    // The next doc is opened in the same view before the check has run.
    shareDoc.detach_cm6!()
    view.dispatch({ changes: { from: 0, to: 9, insert: 'second doc' } })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(errors).to.deep.equal([])
  })

  it('should check the content once for changes that arrive together', async function () {
    const editor = new EditorFacade(view)
    const shareDoc = Object.assign(new EventEmitter(), {
      getText: sinon.spy(() => editor.getValue()),
      detach_cm6: undefined as undefined | (() => void),
    })

    // @ts-ignore
    editor.attachShareJs(shareDoc)
    shareDoc.emit('insert', 0, 'a')
    shareDoc.emit('insert', 1, 'b')
    shareDoc.emit('delete', 0, 'a')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(shareDoc.getText).to.have.been.calledOnce
  })
})

describe('HistoryOTAdapter remote ops', function () {
  let view: EditorView

  afterEach(function () {
    view?.destroy()
  })

  const tick = () => new Promise(resolve => setTimeout(resolve, 0))

  const snapshotWithTrackedDelete = (
    content: string,
    { pos, length }: { pos: number; length: number }
  ) => {
    const snapshot = new StringFileData(content)
    const op = new TextOperation()
    if (pos > 0) {
      op.retain(pos)
    }
    op.retain(length, {
      tracking: new TrackingProps(
        'delete',
        'user-1',
        new Date('2025-01-01T00:00:00.000Z')
      ),
    })
    if (pos + length < content.length) {
      op.retain(content.length - pos - length)
    }
    snapshot.edit(op)
    return snapshot
  }

  const setup = (contentOrSnapshot: string | StringFileData) => {
    const snapshot =
      typeof contentOrSnapshot === 'string'
        ? new StringFileData(contentOrSnapshot)
        : contentOrSnapshot

    const shareDoc = Object.assign(new EventEmitter(), {
      otType: 'history-ot',
      snapshot,
      getText: () =>
        shareDoc.snapshot.getContent({ filterTrackedDeletes: true }),
    })

    const errors: unknown[] = []
    shareDoc.on('error', (error: unknown) => errors.push(error))

    // Emit a remote batch like sharejs `_otApply`: set the post-batch snapshot
    // first, then pass the old snapshot as the 2nd arg (vendor/libs/sharejs.js).
    const applyRemote = (operations: EditOperation[]) => {
      const oldSnapshot = shareDoc.snapshot
      shareDoc.snapshot = historyOTType.apply(oldSnapshot, operations)
      shareDoc.emit('remoteop', operations, oldSnapshot)
    }

    const currentDoc = {
      historyOTShareDoc: shareDoc,
      doc: { _doc: shareDoc },
    }
    const state = EditorState.create({
      doc: snapshot.getContent({ filterTrackedDeletes: true }),
      extensions: [historyOT(currentDoc as any)],
    })
    view = new EditorView({ state })
    const editor = new EditorFacade(view)
    editor.attachShareJs(shareDoc as any)

    return { shareDoc, errors, applyRemote }
  }

  it('refreshes comment decorations when a remote AddCommentOperation arrives', async function () {
    const { errors, applyRemote } = setup('hello world')
    expect(view.state.field(rangesState).decorations.size).to.equal(0)

    applyRemote([new AddCommentOperation('thread-1', [new Range(0, 5)])])

    expect(view.state.field(rangesState).comments.length).to.equal(1)
    expect(view.state.field(rangesState).decorations.size).to.equal(1)
    await tick()
    expect(errors).to.deep.equal([])
  })

  it('drops the decoration when a remote SetCommentStateOperation resolves it', async function () {
    const snapshot = new StringFileData('hello world')
    new AddCommentOperation('thread-1', [new Range(0, 5)]).apply(snapshot)
    const { errors, applyRemote } = setup(snapshot)
    expect(view.state.field(rangesState).decorations.size).to.equal(1)

    applyRemote([new SetCommentStateOperation('thread-1', true)])

    expect(view.state.field(rangesState).decorations.size).to.equal(0)
    await tick()
    expect(errors).to.deep.equal([])
  })

  it('interprets each operation against the document produced by the previous one', async function () {
    const { shareDoc, errors, applyRemote } = setup('abc')

    const opA = new TextOperation()
    opA.remove(1)
    opA.retain(2)

    const opB = new TextOperation()
    opB.retain(2)
    opB.insert('X')

    applyRemote([opA, opB])

    expect(shareDoc.snapshot.getContent()).to.equal('bcX')
    expect(view.state.doc.toString()).to.equal('bcX')
    await tick()
    expect(errors).to.deep.equal([])
  })

  it('maps positions through tracked deletes advanced by earlier operations', async function () {
    const { shareDoc, errors, applyRemote } = setup(
      snapshotWithTrackedDelete('AAAAddBBBB', { pos: 4, length: 2 })
    )
    expect(view.state.doc.toString()).to.equal('AAAABBBB')

    const opA = new TextOperation()
    opA.remove(4)
    opA.retain(6)

    const opB = new TextOperation()
    opB.retain(6)
    opB.insert('X')

    applyRemote([opA, opB])

    expect(
      shareDoc.snapshot.getContent({ filterTrackedDeletes: true })
    ).to.equal('BBBBX')
    expect(view.state.doc.toString()).to.equal('BBBBX')
    await tick()
    expect(errors).to.deep.equal([])
  })

  it('stops applying a batch that does not fit the snapshot', async function () {
    const { shareDoc, errors } = setup('abc')
    // flush the attach-time content check while still in sync
    await tick()

    const opA = new TextOperation()
    opA.remove(1)
    opA.retain(2)

    // opA fits and is walked; opB cannot apply to the document opA produced.
    // Nothing from the batch may reach the editor, opA's part included.
    const opB = new TextOperation()
    opB.retain(4)

    shareDoc.emit(
      'remoteop',
      [opA, opB],
      StringFileData.fromRaw(shareDoc.snapshot.toRaw())
    )

    expect(errors).to.have.length(1)
    expect(view.state.doc.toString()).to.equal('abc')
  })

  it('reports a single operation that does not fit the snapshot', async function () {
    const { shareDoc, errors } = setup('abc')
    // flush the attach-time content check while still in sync
    await tick()

    const op = new TextOperation()
    op.retain(4)

    shareDoc.emit('remoteop', [op], shareDoc.snapshot)

    await tick()
    expect(errors).to.have.length(1)
    expect(view.state.doc.toString()).to.equal('abc')
  })

  it('does not check the content of a doc it was detached from', async function () {
    const { shareDoc, errors } = setup('first doc')

    // The next doc is opened in the same view before the attach-time check has run.
    ;(shareDoc as any).detach_cm6()
    view.dispatch({
      changes: { from: 0, to: 9, insert: 'second doc' },
      annotations: Transaction.remote.of(true),
    })
    await tick()

    expect(errors).to.deep.equal([])
  })

  it('checks the content once for remote ops that arrive together', async function () {
    const { shareDoc, errors, applyRemote } = setup('abc')
    const getText = sinon.spy(shareDoc, 'getText')

    for (const [length, char] of [
      [3, 'd'],
      [4, 'e'],
      [5, 'f'],
    ] as const) {
      const op = new TextOperation()
      op.retain(length)
      op.insert(char)
      applyRemote([op])
    }
    await tick()

    expect(view.state.doc.toString()).to.equal('abcdef')
    expect(getText).to.have.been.calledOnce
    expect(errors).to.deep.equal([])
  })

  it('reports divergence between the editor and the snapshot after a remote op', async function () {
    const { shareDoc, errors } = setup('abc')
    // flush the attach-time content check while still in sync
    await tick()
    expect(errors).to.deep.equal([])

    const oldSnapshot = shareDoc.snapshot
    shareDoc.snapshot = new StringFileData('abcd')
    shareDoc.emit('remoteop', [], oldSnapshot)

    await tick()
    expect(errors).to.have.length(1)
  })

  describe('clearing tracking on a tracked deletion (reject)', function () {
    const clearTracking = (before: number, length: number, after: number) => {
      const op = new TextOperation()
      op.retain(before)
      op.retain(length, { tracking: new ClearTrackingProps() })
      op.retain(after)
      return op
    }

    it('shows the text again', async function () {
      const { shareDoc, errors, applyRemote } = setup(
        snapshotWithTrackedDelete('abcxyzdef', { pos: 3, length: 3 })
      )
      expect(view.state.doc.toString()).to.equal('abcdef')

      applyRemote([clearTracking(3, 3, 3)])

      expect(view.state.doc.toString()).to.equal('abcxyzdef')
      expect(shareDoc.snapshot.getTrackedChanges().length).to.equal(0)
      expect(view.state.field(rangesState).decorations.size).to.equal(0)
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('shows only the cleared part of a deletion', async function () {
      const { errors, applyRemote } = setup(
        snapshotWithTrackedDelete('abcxyzdef', { pos: 3, length: 3 })
      )

      applyRemote([clearTracking(3, 1, 5)])

      expect(view.state.doc.toString()).to.equal('abcxdef')
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('shows adjacent deletions in order', async function () {
      const snapshot = StringFileData.fromRaw({
        content: 'abcxyzuvdef',
        trackedChanges: [
          {
            range: { pos: 3, length: 3 },
            tracking: {
              type: 'delete',
              userId: 'a',
              ts: '2026-01-01T00:00:00.000Z',
            },
          },
          {
            range: { pos: 6, length: 2 },
            tracking: {
              type: 'delete',
              userId: 'b',
              ts: '2026-01-01T00:00:00.000Z',
            },
          },
        ],
      })
      const { errors, applyRemote } = setup(snapshot)
      expect(view.state.doc.toString()).to.equal('abcdef')

      applyRemote([clearTracking(3, 5, 3)])

      expect(view.state.doc.toString()).to.equal('abcxyzuvdef')
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('leaves the text alone when clearing a tracked insertion (accept)', async function () {
      const snapshot = new StringFileData('abcQUUXdef')
      const insert = new TextOperation()
      insert.retain(3)
      insert.retain(4, {
        tracking: new TrackingProps('insert', 'user-1', new Date()),
      })
      insert.retain(3)
      snapshot.edit(insert)
      const { shareDoc, errors, applyRemote } = setup(snapshot)

      applyRemote([clearTracking(3, 4, 3)])

      expect(view.state.doc.toString()).to.equal('abcQUUXdef')
      expect(shareDoc.snapshot.getTrackedChanges().length).to.equal(0)
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('applies after an earlier operation in the same batch shifted the text', async function () {
      const { errors, applyRemote } = setup(
        snapshotWithTrackedDelete('abcxyzdef', { pos: 3, length: 3 })
      )

      const remove = new TextOperation()
      remove.remove(1)
      remove.retain(8)

      applyRemote([remove, clearTracking(2, 3, 3)])

      expect(view.state.doc.toString()).to.equal('bcxyzdef')
      await tick()
      expect(errors).to.deep.equal([])
    })

    it('applies from a captured base state when the snapshot has already moved on', async function () {
      const { shareDoc, errors } = setup(
        snapshotWithTrackedDelete('abcxyzdef', { pos: 3, length: 3 })
      )
      expect(view.state.doc.toString()).to.equal('abcdef')

      const remove = new TextOperation()
      remove.remove(1)
      remove.retain(8)
      const operations = [
        remove,
        new AddCommentOperation('thread-1', [new Range(0, 2)]),
        clearTracking(2, 3, 3),
      ]

      // A snapshot-backed doc is mutated in place, so it hands over a copy of its
      // file data; its batches interleave comment and text operations.
      const oldSnapshot = shareDoc.snapshot
      const baseState = StringFileData.fromRaw(oldSnapshot.toRaw())
      shareDoc.snapshot = historyOTType.apply(oldSnapshot, operations)
      shareDoc.emit('remoteop', operations, baseState)

      expect(view.state.doc.toString()).to.equal('bcxyzdef')
      expect(view.state.field(rangesState).comments.length).to.equal(1)
      await tick()
      expect(errors).to.deep.equal([])
    })
  })

  it('removes nothing from the editor when a tracked deletion is accepted', async function () {
    const { shareDoc, errors, applyRemote } = setup(
      snapshotWithTrackedDelete('abcxyzdef', { pos: 3, length: 3 })
    )

    const accept = new TextOperation()
    accept.retain(3)
    accept.remove(3)
    accept.retain(3)
    applyRemote([accept])

    expect(view.state.doc.toString()).to.equal('abcdef')
    expect(shareDoc.snapshot.getContent()).to.equal('abcdef')
    expect(view.state.field(rangesState).decorations.size).to.equal(0)
    await tick()
    expect(errors).to.deep.equal([])
  })

  it('does not show text that arrives already tracked as deleted', async function () {
    const { shareDoc, errors, applyRemote } = setup('abcdef')

    const insert = new TextOperation()
    insert.retain(3)
    insert.insert('xyz', {
      tracking: new TrackingProps(
        'delete',
        'user-1',
        new Date('2025-01-01T00:00:00.000Z')
      ),
    })
    insert.retain(3)
    applyRemote([insert])

    expect(view.state.doc.toString()).to.equal('abcdef')
    expect(shareDoc.snapshot.getContent()).to.equal('abcxyzdef')
    await tick()
    expect(errors).to.deep.equal([])
  })
})
