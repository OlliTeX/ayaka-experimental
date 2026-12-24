import { expect } from 'chai'
import * as core from '@overleaf/editor-core'
import {
  TrackedChangeCollector,
  classifyResolvedTrackedChanges,
} from '../../../../storage/lib/tracked_change_events.ts'

const {
  AddFileOperation,
  Change,
  EditFileOperation,
  File,
  MoveFileOperation,
  Origin,
  Snapshot,
  TextOperation,
} = core

const TS = '2026-01-01T00:00:00.000Z'

// v2 author ids are user ids, and editor-core rejects anything that is not one
const RESOLVER = '65a0000000000000000000a0'
const AUTHOR = '65a0000000000000000000a1'
const FIRST = '65a0000000000000000000a2'
const SECOND = '65a0000000000000000000a3'

function trackedChange(pos, length, type, userId) {
  return { range: { pos, length }, tracking: { type, userId, ts: TS } }
}

function fileWith(content, trackedChanges) {
  return File.fromRaw({ content, trackedChanges })
}

function operation(ops) {
  return TextOperation.fromJSON({ textOperation: ops })
}

const CLEAR = length => ({ r: length, tracking: { type: 'none' } })

function editorChange(operations, userId = RESOLVER) {
  return new Change(
    operations,
    new Date(),
    [],
    new Origin(core.EDITOR_ORIGIN_KIND),
    [userId]
  )
}

function snapshotWith(files) {
  const snapshot = new Snapshot()
  for (const [pathname, file] of Object.entries(files)) {
    snapshot.addFile(pathname, file)
  }
  return snapshot
}

function failingBlobStore() {
  const blobStore = {
    calls: 0,
    async getBlob() {
      blobStore.calls++
      throw new Error('blob store is down')
    },
    async getString() {
      blobStore.calls++
      throw new Error('blob store is down')
    },
    async getObject() {
      blobStore.calls++
      throw new Error('blob store is down')
    },
  }
  return blobStore
}

describe('classifyResolvedTrackedChanges', function () {
  it('reports a tracked insert that keeps its text as accepted', function () {
    const file = fileWith('Hello world', [
      trackedChange(6, 5, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([6, CLEAR(5)])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: {
          op: { p: 6, i: 'world' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('reports a tracked insert that loses its text as rejected', function () {
    const file = fileWith('Hello world', [
      trackedChange(6, 5, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(file, operation([6, -5]))

    expect(resolved).to.deep.equal([
      {
        action: 'reject',
        change: {
          op: { p: 6, i: 'world' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('reports a tracked delete that keeps its text as rejected', function () {
    const file = fileWith('Hello cruel world', [
      trackedChange(6, 6, 'delete', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([6, CLEAR(6), 5])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'reject',
        change: {
          op: { p: 6, d: 'cruel ' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('reports a tracked delete that loses its text as accepted', function () {
    const file = fileWith('Hello cruel world', [
      trackedChange(6, 6, 'delete', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(file, operation([6, -6, 5]))

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: {
          op: { p: 6, d: 'cruel ' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('positions a change where the editor shows it, not where history holds it', function () {
    // 'aaa' then a tracked delete of 'DEL' then a tracked insert of 'INS': the
    // deleted text is not on screen, so the insert reads three characters
    // earlier than its position in the full content.
    const file = fileWith('aaaDELINS', [
      trackedChange(3, 3, 'delete', AUTHOR),
      trackedChange(6, 3, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([3, 3, CLEAR(3)])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: {
          op: { p: 3, i: 'INS' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('reports only the part of a tracked insert that was resolved', function () {
    const file = fileWith('Hello world', [
      trackedChange(6, 5, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([6, CLEAR(2), 3])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: {
          op: { p: 6, i: 'wo' },
          metadata: { user_id: AUTHOR },
        },
      },
    ])
  })

  it('reports every change one operation resolves, with its own author', function () {
    const file = fileWith('aaabbbccc', [
      trackedChange(3, 3, 'insert', FIRST),
      trackedChange(6, 3, 'delete', SECOND),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([3, CLEAR(3), CLEAR(3)])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: {
          op: { p: 3, i: 'bbb' },
          metadata: { user_id: FIRST },
        },
      },
      {
        action: 'reject',
        change: {
          op: { p: 6, d: 'ccc' },
          metadata: { user_id: SECOND },
        },
      },
    ])
  })

  it('matches each resolution to only the changes it overlaps', function () {
    const file = fileWith('aabbccddee', [
      trackedChange(0, 2, 'insert', FIRST),
      trackedChange(4, 4, 'insert', SECOND),
      trackedChange(8, 2, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation([CLEAR(1), 4, CLEAR(2), -3])
    )

    expect(resolved).to.deep.equal([
      {
        action: 'accept',
        change: { op: { p: 0, i: 'a' }, metadata: { user_id: FIRST } },
      },
      {
        action: 'accept',
        change: { op: { p: 5, i: 'cd' }, metadata: { user_id: SECOND } },
      },
      {
        action: 'reject',
        change: { op: { p: 7, i: 'd' }, metadata: { user_id: SECOND } },
      },
      {
        action: 'reject',
        change: { op: { p: 8, i: 'ee' }, metadata: { user_id: AUTHOR } },
      },
    ])
  })

  it('reports nothing for a removal of text that was not a suggestion', function () {
    const file = fileWith('Hello world', [
      trackedChange(6, 5, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(file, operation([-5, 6]))

    expect(resolved).to.deep.equal([])
  })

  it('reports nothing for an operation that only inserts and retains', function () {
    const file = fileWith('Hello world', [
      trackedChange(6, 5, 'insert', AUTHOR),
    ])

    const resolved = classifyResolvedTrackedChanges(
      file,
      operation(['Say: ', 11])
    )

    expect(resolved).to.deep.equal([])
  })

  it('reports nothing for a file with no tracked changes', function () {
    const resolved = classifyResolvedTrackedChanges(
      fileWith('Hello world', []),
      operation([6, -5])
    )

    expect(resolved).to.deep.equal([])
  })
})

describe('TrackedChangeCollector', function () {
  let collector, blobStore

  beforeEach(function () {
    collector = new TrackedChangeCollector()
    blobStore = failingBlobStore()
  })

  it('builds one action per file, resolver and action type', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([6, CLEAR(5)])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0]).to.deep.include({
      type: 'accept',
      userId: RESOLVER,
      pathname: 'main.tex',
      changeContributors: [AUTHOR],
    })
    expect(actions[0].previews).to.have.length(1)
    expect(actions[0].previews[0]).to.deep.include({
      startLine: 1,
      sliceStart: 0,
      slice: 'Hello world',
      userIds: [AUTHOR],
    })
    expect(actions[0].previews[0].changes).to.deep.equal([
      { i: 'world', d: undefined, p: 6 },
    ])
  })

  it('separates accepted and rejected changes made by one operation', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('aaabbbccc', [
        trackedChange(3, 3, 'insert', FIRST),
        trackedChange(6, 3, 'delete', SECOND),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([3, CLEAR(3), CLEAR(3)])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions.map(action => action.type)).to.have.members([
      'accept',
      'reject',
    ])
    expect(
      actions.find(action => action.type === 'accept').changeContributors
    ).to.deep.equal([FIRST])
    expect(
      actions.find(action => action.type === 'reject').changeContributors
    ).to.deep.equal([SECOND])
  })

  it('classifies an edit of a file the change renamed first', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new MoveFileOperation('main.tex', 'intro.tex'),
        new EditFileOperation('intro.tex', operation([6, CLEAR(5)])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0]).to.deep.include({
      type: 'accept',
      pathname: 'intro.tex',
      changeContributors: [AUTHOR],
    })
  })

  it('does not classify an edit of a file added at a pathname the change freed', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new MoveFileOperation('main.tex', 'old.tex'),
        new AddFileOperation('main.tex', File.fromString('Hello there')),
        new EditFileOperation('main.tex', operation([6, -5])),
        new EditFileOperation('old.tex', operation([6, -5])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0]).to.deep.include({
      type: 'reject',
      pathname: 'old.tex',
      changeContributors: [AUTHOR],
    })
  })

  it('classifies edits before and after a rename against one file', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('aaabbbccc', [
        trackedChange(3, 3, 'insert', FIRST),
        trackedChange(6, 3, 'insert', SECOND),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([3, CLEAR(3), 3])),
        new MoveFileOperation('main.tex', 'intro.tex'),
        new EditFileOperation('intro.tex', operation([6, -3])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(2)
    const accepted = actions.find(action => action.type === 'accept')
    expect(accepted).to.deep.include({
      pathname: 'main.tex',
      changeContributors: [FIRST],
    })
    const rejected = actions.find(action => action.type === 'reject')
    expect(rejected).to.deep.include({
      pathname: 'intro.tex',
      changeContributors: [SECOND],
    })
  })

  it('classifies an edit of a file the change then removes', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([6, CLEAR(5)])),
        new MoveFileOperation('main.tex', ''),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0]).to.deep.include({
      type: 'accept',
      pathname: 'main.tex',
      changeContributors: [AUTHOR],
    })
  })

  it('classifies a second edit of a file against what the first left behind', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('aaabbbccc', [
        trackedChange(3, 3, 'insert', FIRST),
        trackedChange(6, 3, 'insert', SECOND),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        // accepts 'bbb', which leaves 'ccc' starting at 6 still tracked
        new EditFileOperation('main.tex', operation([3, CLEAR(3), 3])),
        new EditFileOperation('main.tex', operation([6, -3])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(2)
    const rejected = actions.find(action => action.type === 'reject')
    expect(rejected.changeContributors).to.deep.equal([SECOND])
    expect(rejected.previews[0].changes).to.deep.equal([
      { i: 'ccc', d: undefined, p: 6 },
    ])
  })

  it('ignores a change that did not come from the history-ot editor', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      new Change(
        [new EditFileOperation('main.tex', operation([6, CLEAR(5)]))],
        new Date(),
        [],
        new Origin('history-resync'),
        [RESOLVER]
      ),
      snapshot,
      blobStore
    )

    expect(collector.getActions()).to.deep.equal([])
  })

  it('ignores a change with no author to attribute the action to', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange(
        [new EditFileOperation('main.tex', operation([6, CLEAR(5)]))],
        null
      ),
      snapshot,
      blobStore
    )

    expect(collector.getActions()).to.deep.equal([])
  })

  it('keeps an anonymous change in the preview without naming its author', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('aaabbbccc', [
        trackedChange(3, 3, 'insert', AUTHOR),
        trackedChange(6, 3, 'insert', 'anonymous'),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([3, CLEAR(3), CLEAR(3)])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0].changeContributors).to.deep.equal([AUTHOR])
    expect(actions[0].previews).to.have.length(1)
    expect(actions[0].previews[0].userIds).to.deep.equal([AUTHOR])
    expect(actions[0].previews[0].changes).to.deep.equal([
      { i: 'bbb', d: undefined, p: 3 },
      { i: 'ccc', d: undefined, p: 6 },
    ])
  })

  it('reports nothing when every resolved change is anonymous', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', 'anonymous'),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([6, CLEAR(5)])),
      ]),
      snapshot,
      blobStore
    )

    expect(collector.getActions()).to.deep.equal([])
  })

  it('classifies an edit against an earlier edit that resolved nothing', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        // types 'XXX', which moves 'world' to 9
        new EditFileOperation('main.tex', operation(['XXX', 11])),
        new EditFileOperation(
          'main.tex',
          new core.AddCommentOperation('comment-id', [new core.Range(0, 3)])
        ),
        new EditFileOperation('main.tex', operation([9, -5])),
      ]),
      snapshot,
      blobStore
    )

    const actions = collector.getActions()
    expect(actions).to.have.length(1)
    expect(actions[0].type).to.equal('reject')
    expect(actions[0].previews[0].changes).to.deep.equal([
      { i: 'world', d: undefined, p: 9 },
    ])
  })

  it('records nothing from a change that fails part way', async function () {
    const snapshot = snapshotWith({
      'main.tex': fileWith('Hello world', [
        trackedChange(6, 5, 'insert', AUTHOR),
      ]),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([6, CLEAR(5)])),
        // base length does not match what the first operation left
        new EditFileOperation('main.tex', operation([3])),
      ]),
      snapshot,
      blobStore
    )

    expect(collector.getActions()).to.deep.equal([])
  })

  it('does not load a file that cannot hold a tracked change', async function () {
    const snapshot = snapshotWith({
      'main.tex': File.createLazyFromBlobs(
        new core.Blob('a'.repeat(40), 11, 11)
      ),
    })

    await collector.collectFromChange(
      editorChange([new EditFileOperation('main.tex', operation([6, -5]))]),
      snapshot,
      blobStore
    )

    expect(blobStore.calls).to.equal(0)
    expect(collector.getActions()).to.deep.equal([])
  })

  it('loads a file that an earlier edit in the change tracks text in', async function () {
    const snapshot = snapshotWith({
      'main.tex': File.createLazyFromBlobs(
        new core.Blob('a'.repeat(40), 11, 11)
      ),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation(
          'main.tex',
          operation([
            11,
            { i: 'X', tracking: { type: 'insert', userId: AUTHOR, ts: TS } },
          ])
        ),
        new EditFileOperation(
          'main.tex',
          new core.AddCommentOperation('comment-id', [new core.Range(0, 3)])
        ),
        new EditFileOperation('main.tex', operation([11, -1])),
      ]),
      snapshot,
      blobStore
    )

    expect(blobStore.calls).to.be.above(0)
  })

  it('carries on when the file will not load', async function () {
    const snapshot = snapshotWith({
      'main.tex': File.createLazyFromBlobs(
        new core.Blob('a'.repeat(40), 11, 11),
        new core.Blob('b'.repeat(40), 50, 50)
      ),
    })

    await collector.collectFromChange(
      editorChange([
        new EditFileOperation('main.tex', operation([6, CLEAR(5)])),
      ]),
      snapshot,
      blobStore
    )

    expect(collector.getActions()).to.deep.equal([])
  })
})
