import { expect } from 'chai'
import {
  AddCommentOperation,
  buildRejectOperation,
  File,
  Range,
  Snapshot,
  StringFileData,
  TextOperation,
  TrackingProps,
} from '@overleaf/editor-core'
import {
  buildProjectRangesFromLiveSnapshot,
  buildRangesFromSnapshot,
} from '../../../../../frontend/js/features/review-panel/utils/snapshot-ranges'

describe('buildRangesFromSnapshot', function () {
  it('includes anchored comments', function () {
    const snapshot = new StringFileData('hello world')
    new AddCommentOperation('c1', [new Range(0, 5)]).apply(snapshot)

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')

    expect(ranges.comments).to.have.length(1)
    expect(ranges.comments[0].id).to.equal('c1')
  })

  it('skips detached comments without throwing', function () {
    const snapshot = new StringFileData('hello world')
    new AddCommentOperation('c1', [new Range(0, 5)]).apply(snapshot)

    // delete the commented text; the comment detaches (its ranges empty out)
    const op = new TextOperation()
    op.remove(5)
    op.retain(6)
    snapshot.edit(op)
    expect(snapshot.getComments().toArray()[0].isEmpty()).to.be.true

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')

    expect(ranges.comments).to.have.length(0)
  })

  it('maps comment text containing a tracked delete', function () {
    const snapshot = new StringFileData('one two three')

    // track-delete "two " inside the comment: both comment ends need mapping
    // and the snippet must come from the visible content
    const op = new TextOperation()
    op.retain(4)
    op.retain(4, {
      tracking: new TrackingProps(
        'delete',
        'user-1',
        new Date('2025-01-01T00:00:00.000Z')
      ),
    })
    op.retain(5)
    snapshot.edit(op)

    new AddCommentOperation('c1', [new Range(0, 13)]).apply(snapshot)

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')

    expect(ranges.comments).to.have.length(1)
    expect(ranges.comments[0].op.p).to.equal(0)
    expect(ranges.comments[0].op.c).to.equal('one three')
  })

  it('maps comment position and text past a tracked delete', function () {
    const snapshot = new StringFileData('one two three')

    // track-delete "one ": the characters stay in the snapshot but are hidden
    // from CodeMirror, so the two coordinate spaces diverge by 4
    const op = new TextOperation()
    op.retain(4, {
      tracking: new TrackingProps(
        'delete',
        'user-1',
        new Date('2025-01-01T00:00:00.000Z')
      ),
    })
    op.retain(9)
    snapshot.edit(op)

    new AddCommentOperation('c1', [new Range(8, 5)]).apply(snapshot)

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')

    expect(ranges.comments).to.have.length(1)
    expect(ranges.comments[0].op.p).to.equal(4)
    expect(ranges.comments[0].op.c).to.equal('three')
  })

  // adjacent deletions by two users share a visible position
  const adjacentDeletions = () =>
    StringFileData.fromRaw({
      content: 'abcxyzuvdef',
      trackedChanges: [
        {
          range: { pos: 3, length: 3 },
          tracking: {
            type: 'delete',
            userId: 'user-a',
            ts: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          range: { pos: 6, length: 2 },
          tracking: {
            type: 'delete',
            userId: 'user-b',
            ts: '2026-01-02T00:00:00.000Z',
          },
        },
      ],
    })

  it('gives adjacent deletions by different users distinct ids', function () {
    const ranges = buildRangesFromSnapshot(adjacentDeletions(), 'doc1')

    expect(ranges.changes.map(change => change.id)).to.deep.equal([
      `change-delete-user-a-${Date.parse('2026-01-01T00:00:00.000Z')}-0`,
      `change-delete-user-b-${Date.parse('2026-01-02T00:00:00.000Z')}-0`,
    ])
    expect(ranges.changes.map(change => change.op)).to.deep.equal([
      { p: 3, d: 'xyz' },
      { p: 3, d: 'uv' },
    ])
  })

  it('numbers changes that share their tracking', function () {
    // two deletions made in one operation carry the same tracking
    const snapshot = StringFileData.fromRaw({
      content: 'abcxyzdefuvwgh',
      trackedChanges: [
        {
          range: { pos: 3, length: 3 },
          tracking: {
            type: 'delete',
            userId: 'user-a',
            ts: '2026-01-01T00:00:00.000Z',
          },
        },
        {
          range: { pos: 9, length: 3 },
          tracking: {
            type: 'delete',
            userId: 'user-a',
            ts: '2026-01-01T00:00:00.000Z',
          },
        },
      ],
    })

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')

    expect(ranges.changes.map(change => change.id)).to.deep.equal([
      `change-delete-user-a-${Date.parse('2026-01-01T00:00:00.000Z')}-0`,
      `change-delete-user-a-${Date.parse('2026-01-01T00:00:00.000Z')}-1`,
    ])
  })

  it('keeps ids when text is inserted before the changes', function () {
    const snapshot = adjacentDeletions()
    const before = buildRangesFromSnapshot(snapshot, 'doc1').changes.map(
      change => change.id
    )

    const op = new TextOperation()
    op.insert('QQ')
    op.retain(11)
    snapshot.edit(op)

    const after = buildRangesFromSnapshot(snapshot, 'doc1').changes.map(
      change => change.id
    )
    expect(after).to.deep.equal(before)
  })

  it('keeps the original id when a change that split it is rejected', function () {
    const snapshot = StringFileData.fromRaw({
      content: 'abcAAAAdef',
      trackedChanges: [
        {
          range: { pos: 3, length: 4 },
          tracking: {
            type: 'insert',
            userId: 'user-a',
            ts: '2026-01-01T00:00:00.000Z',
          },
        },
      ],
    })
    const ids = () =>
      buildRangesFromSnapshot(snapshot, 'doc1').changes.map(change => change.id)
    const before = ids()

    // another user's tracked insertion lands inside it, splitting it in two
    const split = new TextOperation()
    split.retain(5)
    split.insert('b', {
      tracking: new TrackingProps(
        'insert',
        'user-b',
        new Date('2026-01-02T00:00:00.000Z')
      ),
    })
    split.retain(5)
    snapshot.edit(split)
    expect(ids(), 'while split').to.deep.equal([
      `change-insert-user-a-${Date.parse('2026-01-01T00:00:00.000Z')}-0`,
      `change-insert-user-b-${Date.parse('2026-01-02T00:00:00.000Z')}-0`,
      `change-insert-user-a-${Date.parse('2026-01-01T00:00:00.000Z')}-1`,
    ])

    // rejecting it removes its text, so the two pieces touch and are merged
    const insertionB = snapshot
      .getTrackedChanges()
      .asSorted()
      .find(change => change.tracking.userId === 'user-b')!
    snapshot.edit(buildRejectOperation(snapshot, [insertionB]))

    const ranges = buildRangesFromSnapshot(snapshot, 'doc1')
    expect(ranges.changes.map(change => change.id)).to.deep.equal(before)
    expect(ranges.changes[0].op).to.deep.equal({ p: 3, i: 'AAAA' })
  })

  it('describes each tracked change by its tracking and snapshot range', function () {
    const ranges = buildRangesFromSnapshot(adjacentDeletions(), 'doc1')

    expect(
      ranges.changes[1].snapshotReference?.tracking.equals(
        new TrackingProps(
          'delete',
          'user-b',
          new Date('2026-01-02T00:00:00.000Z')
        )
      )
    ).to.be.true
    expect(ranges.changes[1].snapshotReference?.range.toRaw()).to.deep.equal({
      pos: 6,
      length: 2,
    })
  })
})

describe('buildProjectRangesFromLiveSnapshot', function () {
  /** Add a doc with `content` and return the file data the comment goes on. */
  function addDoc(snapshot: Snapshot, path: string, content: string) {
    snapshot.addFile(path, File.fromString(content))
    return snapshot.getFile(path)!.data as StringFileData
  }

  it('reads the ranges of every doc the snapshot holds', function () {
    const snapshot = new Snapshot()
    new AddCommentOperation('c1', [new Range(0, 5)]).apply(
      addDoc(snapshot, 'main.tex', 'hello world')
    )
    new AddCommentOperation('c2', [new Range(0, 4)]).apply(
      addDoc(snapshot, 'chapters/one.tex', 'once upon a time')
    )

    const projectRanges = buildProjectRangesFromLiveSnapshot(snapshot)

    expect([...projectRanges.keys()]).to.have.members([
      'main.tex',
      'chapters/one.tex',
    ])
    expect(projectRanges.get('main.tex').comments[0].id).to.equal('c1')
    expect(projectRanges.get('chapters/one.tex').comments[0].id).to.equal('c2')
  })

  it('leaves out a file whose content the editor has not loaded', function () {
    // A doc arrives in a chunk as its hash and length, and has no ranges to read until
    // its content is fetched; the overview fills it in when that lands.
    const snapshot = new Snapshot()
    addDoc(snapshot, 'main.tex', 'hello world')
    snapshot.addFile(
      'unloaded.tex',
      File.fromHash('0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a')
    )

    const projectRanges = buildProjectRangesFromLiveSnapshot(snapshot)

    expect([...projectRanges.keys()]).to.deep.equal(['main.tex'])
  })
})
