import { expect, describe, beforeEach, it } from 'vitest'
import { buildSyncOperations } from '../../lib/build_sync_operations.ts'
import type { SyncMove, SyncUpsert } from '../../lib/build_sync_operations.ts'
import Change from '../../lib/change.ts'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'
import Operation from '../../lib/operation/index.ts'
import TextOperation from '../../lib/operation/text_operation.ts'
import AddFileOperation from '../../lib/operation/add_file_operation.ts'
import EditFileOperation from '../../lib/operation/edit_file_operation.ts'
import MoveFileOperation from '../../lib/operation/move_file_operation.ts'
import SetFileMetadataOperation from '../../lib/operation/set_file_metadata_operation.ts'
import { rootDocCandidate } from '../../lib/root_doc.ts'
import { computeDiffs } from '../../lib/compute_diffs.ts'
import {
  SyncPathConflictError,
  SyncTooLargeError,
  SyncTooManyFilesError,
} from '../../lib/errors.ts'
import { isDocumentMetadata } from '../../lib/file_metadata.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'
import type { FileMetadata, RootDocCandidate } from '../../lib/types.ts'

const IMPORTED_AT = new Date('2026-12-01T00:00:00.000Z')

describe('buildSyncOperations', function () {
  let blobStore: InMemoryBlobStore
  let head: Snapshot

  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
    head = new Snapshot()
  })

  async function addDoc(
    pathname: string,
    content: string,
    { metadata, ranges }: { metadata?: FileMetadata; ranges?: object } = {}
  ) {
    const blob = await blobStore.putString(content)
    const rangesBlob = ranges ? await blobStore.putObject(ranges) : undefined
    head.addFile(pathname, File.createLazyFromBlobs(blob, rangesBlob, metadata))
  }

  async function addBinary(
    pathname: string,
    content: string,
    metadata?: FileMetadata
  ) {
    const blob = await blobStore.putBinary(content)
    head.addFile(pathname, File.createLazyFromBlobs(blob, undefined, metadata))
  }

  async function text(pathname: string, content: string): Promise<SyncUpsert> {
    return { pathname, blob: await blobStore.putString(content) }
  }

  async function binary(
    pathname: string,
    content: string
  ): Promise<SyncUpsert> {
    return { pathname, blob: await blobStore.putBinary(content) }
  }

  async function move(
    from: string,
    to: string,
    content: string
  ): Promise<SyncMove> {
    return { from, to, blob: await blobStore.putString(content) }
  }

  function build(
    opts: {
      upserts?: SyncUpsert[]
      removals?: string[]
      moves?: SyncMove[]
      rootDocCandidates?: RootDocCandidate[]
      maxBytes?: number
      maxFiles?: number
      diff?: (before: string, after: string) => ReturnType<typeof computeDiffs>
    } = {}
  ) {
    return buildSyncOperations({
      head,
      upserts: opts.upserts ?? [],
      removals: opts.removals ?? [],
      moves: opts.moves ?? [],
      rootDocCandidates: opts.rootDocCandidates,
      maxBytes: opts.maxBytes ?? Infinity,
      maxFiles: opts.maxFiles ?? 2000,
      importedAt: IMPORTED_AT,
      blobStore,
      diff: opts.diff,
    })
  }

  function apply(operations: Operation[]) {
    head.applyAll([new Change(operations, new Date())], { strict: true })
  }

  /** The doc at `pathname`, loaded: the snapshot itself holds docs unloaded. */
  async function loadedAt(pathname: string) {
    const file = head.getFile(pathname)
    expect(file, pathname).to.exist
    return await file!.loadEager(blobStore)
  }

  async function contentAt(pathname: string) {
    return (await loadedAt(pathname)).getContent()
  }

  /** The size `maxBytes` is checked against, where the change is all ASCII. */
  function changeBytes(operations: Operation[]) {
    return (
      operations.reduce(
        (sum, op) => sum + JSON.stringify(op.toRaw()).length,
        0
      ) +
      operations.length +
      1
    )
  }

  /** Builds with a budget one byte short of the edits in place. */
  async function buildOverBudget(
    setUp: () => Promise<void>,
    upserts: SyncUpsert[]
  ) {
    await setUp()
    const { operations: inPlace } = await build({ upserts })
    head = new Snapshot()
    await setUp()
    return await build({ upserts, maxBytes: changeBytes(inPlace) - 1 })
  }

  function describeOps(operations: Operation[]) {
    return operations.map(op => {
      if (op instanceof MoveFileOperation) {
        return op.isRemoveFile()
          ? `remove ${op.getPathname()}`
          : `move ${op.getPathname()} ${op.getNewPathname()}`
      }
      if (op instanceof AddFileOperation) return `add ${op.getPathname()}`
      if (op instanceof EditFileOperation) return `edit ${op.getPathname()}`
      if (op instanceof SetFileMetadataOperation) {
        return `metadata ${op.getPathname()}`
      }
      return op.constructor.name
    })
  }

  describe('docs', function () {
    it('edits a doc in place to the new content', async function () {
      await addDoc('main.tex', 'one two')
      const { operations } = await build({
        upserts: [await text('main.tex', 'one two three')],
      })
      expect(describeOps(operations)).to.deep.equal(['edit main.tex'])
      apply(operations)
      expect(await contentAt('main.tex')).to.equal('one two three')
    })

    it('keeps the comments of a doc it edits', async function () {
      await addDoc('main.tex', 'one two', {
        ranges: { comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }] },
      })
      const { operations } = await build({
        upserts: [await text('main.tex', 'zero one two')],
      })
      apply(operations)
      const comments = (await loadedAt('main.tex')).getComments().toArray()
      expect(comments.map(c => [c.id, c.ranges[0].pos])).to.deep.equal([
        ['c1', 5],
      ])
    })

    it('never writes a tracked change', async function () {
      await addDoc('main.tex', 'one two')
      const { operations } = await build({
        upserts: [await text('main.tex', 'one three')],
      })
      apply(operations)
      expect((await loadedAt('main.tex')).getTrackedChanges().length).to.equal(
        0
      )
    })

    it('reports nothing to do where the content already matches', async function () {
      await addDoc('main.tex', 'same')
      const result = await build({ upserts: [await text('main.tex', 'same')] })
      expect(result).to.deep.equal({ operations: [], status: 'noop' })
    })

    it('computes the diff with the function it is given', async function () {
      await addDoc('main.tex', 'one')
      const calls: string[][] = []
      await build({
        upserts: [await text('main.tex', 'two')],
        diff: (before, after) => {
          calls.push([before, after])
          return computeDiffs(before, after)
        },
      })
      expect(calls).to.deep.equal([['one', 'two']])
    })

    it('replaces a doc that has become a binary file', async function () {
      await addDoc('data.txt', 'text')
      const { operations } = await build({
        upserts: [await binary('data.txt', '\u0000bytes')],
      })
      expect(describeOps(operations)).to.deep.equal([
        'remove data.txt',
        'add data.txt',
      ])
    })
  })

  describe('metadata', function () {
    it('keeps the root doc and bibliography flags on a doc it edits', async function () {
      await addDoc('main.tex', 'one', {
        metadata: { main: true, mainBibliography: true },
      })
      const { operations } = await build({
        upserts: [await text('main.tex', 'two')],
      })
      expect(describeOps(operations)).to.deep.equal(['edit main.tex'])
    })

    it('drops where a linked file came from when the file changes', async function () {
      await addBinary('image.png', 'old', {
        provider: 'url',
        url: 'https://example.com/image.png',
      } as FileMetadata)
      const { operations } = await build({
        upserts: [await binary('image.png', 'new')],
      })
      apply(operations)
      expect(head.getFile('image.png')!.getMetadata()).to.deep.equal({
        importedAt: IMPORTED_AT.toISOString(),
      })
    })

    it('leaves a binary file whose bytes are unchanged alone', async function () {
      await addBinary('image.png', '\u0000bytes', {
        importedAt: '2026-01-01T00:00:00.000Z',
      })
      const { status } = await build({
        upserts: [await binary('image.png', '\u0000bytes')],
      })
      expect(status).to.equal('noop')
    })

    it('marks a binary file whose bytes are text as a file', async function () {
      const { operations } = await build({
        upserts: [await binary('data.csv', 'a,b\r\n')],
      })
      apply(operations)
      expect(
        isDocumentMetadata(head.getFile('data.csv')!.getMetadata())
      ).to.equal(false)
    })
  })

  describe('removals', function () {
    it('removes a file history holds', async function () {
      await addDoc('gone.tex', 'x')
      const { operations } = await build({ removals: ['gone.tex'] })
      expect(describeOps(operations)).to.deep.equal(['remove gone.tex'])
    })

    it('skips a pathname history does not hold', async function () {
      const result = await build({ removals: ['never.tex'] })
      expect(result).to.deep.equal({ operations: [], status: 'noop' })
    })

    it('removes before adding, so a file can become a folder', async function () {
      await addDoc('chapter', 'x')
      const { operations } = await build({
        removals: ['chapter'],
        upserts: [await text('chapter/one.tex', 'y')],
      })
      expect(describeOps(operations)).to.deep.equal([
        'remove chapter',
        'add chapter/one.tex',
      ])
      apply(operations)
    })

    it('refuses a file where a folder stays', async function () {
      await addDoc('chapter/one.tex', 'x')
      await expect(
        build({ upserts: [await text('chapter', 'y')] })
      ).to.be.rejectedWith(SyncPathConflictError)
    })
  })

  describe('moves', function () {
    it('moves a renamed file, keeping it', async function () {
      await addDoc('old.tex', 'content', {
        ranges: { comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }] },
      })
      const { operations } = await build({
        moves: [await move('old.tex', 'new.tex', 'content')],
      })
      expect(describeOps(operations)).to.deep.equal(['move old.tex new.tex'])
      apply(operations)
      expect(head.getFile('old.tex')).not.to.exist
      expect((await loadedAt('new.tex')).getComments().length).to.equal(1)
    })

    it('edits a moved doc whose content changed', async function () {
      await addDoc('old.tex', 'one two', {
        ranges: { comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }] },
      })
      const { operations } = await build({
        moves: [await move('old.tex', 'new.tex', 'one two three')],
      })
      expect(describeOps(operations)).to.deep.equal([
        'move old.tex new.tex',
        'edit new.tex',
      ])
      apply(operations)
      expect(await contentAt('new.tex')).to.equal('one two three')
      expect((await loadedAt('new.tex')).getComments().length).to.equal(1)
    })

    it('carries the root doc flag with a renamed root doc', async function () {
      await addDoc('main.tex', 'content', { metadata: { main: true } })
      const { operations } = await build({
        moves: [await move('main.tex', 'paper.tex', 'content')],
      })
      apply(operations)
      expect(head.getPathnameWithDocFlag('main')).to.equal('paper.tex')
    })

    it('removes the source and edits the target where the target is taken', async function () {
      await addDoc('a.tex', 'from a')
      await addDoc('b.tex', 'b')
      const { operations } = await build({
        moves: [await move('a.tex', 'b.tex', 'from a')],
      })
      expect(describeOps(operations)).to.deep.equal([
        'remove a.tex',
        'edit b.tex',
      ])
      apply(operations)
      expect(await contentAt('b.tex')).to.equal('from a')
    })

    it('adds the target where the source is gone', async function () {
      const { operations } = await build({
        moves: [await move('a.tex', 'b.tex', 'from a')],
      })
      expect(describeOps(operations)).to.deep.equal(['add b.tex'])
    })

    it('runs a chain from its end', async function () {
      await addDoc('a.tex', 'a')
      await addDoc('b.tex', 'b')
      const { operations } = await build({
        moves: [
          await move('a.tex', 'b.tex', 'a'),
          await move('b.tex', 'c.tex', 'b'),
        ],
      })
      expect(describeOps(operations)).to.deep.equal([
        'move b.tex c.tex',
        'move a.tex b.tex',
      ])
      apply(operations)
      expect(await contentAt('b.tex')).to.equal('a')
      expect(await contentAt('c.tex')).to.equal('b')
    })

    it('moves a file out of the way of a folder another move needs', async function () {
      await addDoc('dir', 'was a file')
      await addDoc('a.tex', 'a')
      const { operations } = await build({
        moves: [
          await move('a.tex', 'dir/b.tex', 'a'),
          await move('dir', 'dir2', 'was a file'),
        ],
      })
      expect(describeOps(operations)).to.deep.equal([
        'move dir dir2',
        'move a.tex dir/b.tex',
      ])
      apply(operations)
    })

    it('empties a folder before another move puts a file there', async function () {
      await addDoc('x/y.tex', 'y')
      await addDoc('w.tex', 'w')
      const { operations } = await build({
        moves: [
          await move('w.tex', 'x', 'w'),
          await move('x/y.tex', 'z.tex', 'y'),
        ],
      })
      expect(describeOps(operations)).to.deep.equal([
        'move x/y.tex z.tex',
        'move w.tex x',
      ])
      apply(operations)
    })

    it('treats a move to the pathname it is at as an edit', async function () {
      await addDoc('a.tex', 'one')
      const { operations } = await build({
        moves: [await move('a.tex', 'a.tex', 'two')],
      })
      expect(describeOps(operations)).to.deep.equal(['edit a.tex'])
    })

    it('removes and adds the files of a cycle', async function () {
      await addDoc('a.tex', 'a')
      await addDoc('b.tex', 'b')
      const { operations } = await build({
        moves: [
          await move('a.tex', 'b.tex', 'a'),
          await move('b.tex', 'a.tex', 'b'),
        ],
      })
      expect(describeOps(operations)).to.deep.equal([
        'remove a.tex',
        'remove b.tex',
        'add b.tex',
        'add a.tex',
      ])
      apply(operations)
      expect(await contentAt('a.tex')).to.equal('b')
      expect(await contentAt('b.tex')).to.equal('a')
    })

    it('refuses a move that puts a file where a folder stays', async function () {
      await addDoc('x.tex', 'x')
      await addDoc('chapter/one.tex', 'one')
      await expect(
        build({ moves: [await move('x.tex', 'chapter', 'x')] })
      ).to.be.rejectedWith(SyncPathConflictError)
    })
  })

  it('emits operations in request order', async function () {
    const { operations } = await build({
      upserts: [await text('b.tex', 'b'), await text('a.tex', 'a')],
    })
    expect(describeOps(operations)).to.deep.equal(['add b.tex', 'add a.tex'])
  })

  describe('root doc', function () {
    it('chooses one in the same change', async function () {
      const main = '\\documentclass{article}\n'
      const { operations } = await build({
        upserts: [
          await text('notes.tex', 'notes'),
          await text('main.tex', main),
        ],
        rootDocCandidates: [
          rootDocCandidate('notes.tex', 'notes')!,
          rootDocCandidate('main.tex', main)!,
        ],
      })
      expect(describeOps(operations).at(-1)).to.equal('metadata main.tex')
      apply(operations)
      expect(head.getPathnameWithDocFlag('main')).to.equal('main.tex')
    })

    it('leaves a recorded root doc alone', async function () {
      await addDoc('paper.tex', 'p', { metadata: { main: true } })
      const main = '\\documentclass{article}\n'
      const { operations } = await build({
        upserts: [await text('main.tex', main)],
        rootDocCandidates: [rootDocCandidate('main.tex', main)!],
      })
      expect(describeOps(operations)).to.deep.equal(['add main.tex'])
    })
  })

  describe('limits', function () {
    it('counts files and the folders they imply against the cap', async function () {
      await expect(
        build({
          upserts: [await text('a/b.tex', 'b'), await text('c.tex', 'c')],
          maxFiles: 2,
        })
      ).to.be.rejectedWith(SyncTooManyFilesError)
    })

    it('counts what the project keeps as well as what is added', async function () {
      await addDoc('kept.tex', 'k')
      await expect(
        build({ upserts: [await text('new.tex', 'n')], maxFiles: 1 })
      ).to.be.rejectedWith(SyncTooManyFilesError)
    })

    it('refuses an add to a project exactly at the cap', async function () {
      await addDoc('one.tex', 'one')
      await addDoc('two.tex', 'two')
      await expect(
        build({ upserts: [await text('new.tex', 'new')], maxFiles: 2 })
      ).to.be.rejectedWith(SyncTooManyFilesError)
    })

    describe('for a project already over the cap', function () {
      beforeEach(async function () {
        // 'a', 'a/one.tex' and 'two.tex': three against a cap of two.
        await addDoc('a/one.tex', 'one')
        await addDoc('two.tex', 'two')
      })

      it('takes an edit', async function () {
        const { operations } = await build({
          upserts: [await text('two.tex', 'changed')],
          maxFiles: 2,
        })
        expect(describeOps(operations)).to.deep.equal(['edit two.tex'])
      })

      it('takes a sync that changes nothing', async function () {
        const { status } = await build({ maxFiles: 2 })
        expect(status).to.equal('noop')
      })

      it('takes a rename', async function () {
        const { operations } = await build({
          moves: [await move('two.tex', 'renamed.tex', 'two')],
          maxFiles: 2,
        })
        expect(describeOps(operations)).to.deep.equal([
          'move two.tex renamed.tex',
        ])
      })

      it('refuses a rename that adds a folder', async function () {
        await expect(
          build({
            moves: [await move('two.tex', 'b/two.tex', 'two')],
            maxFiles: 2,
          })
        ).to.be.rejectedWith(SyncTooManyFilesError)
      })

      it('takes an add that a removal makes room for', async function () {
        const { operations } = await build({
          upserts: [await text('new.tex', 'new')],
          removals: ['two.tex'],
          maxFiles: 2,
        })
        expect(describeOps(operations)).to.deep.equal([
          'remove two.tex',
          'add new.tex',
        ])
      })

      it('refuses a sync that grows it', async function () {
        await expect(
          build({ upserts: [await text('new.tex', 'new')], maxFiles: 2 })
        ).to.be.rejectedWith(SyncTooManyFilesError)
      })
    })

    it('replaces a doc without comments by hash first to fit', async function () {
      const big = 'x'.repeat(2000)
      await addDoc('plain.tex', 'plain')
      await addDoc('commented.tex', 'one two', {
        ranges: { comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }] },
      })
      // The commented doc's edit is heavier; only rank puts the plain one first.
      const upserts = [
        await text('plain.tex', `plain ${big}`),
        await text('commented.tex', `one two ${big}${'y'.repeat(200)}`),
      ]
      // The size of the change with both edited in place.
      const { operations: whole } = await build({ upserts })
      const bytes = changeBytes(whole)

      head = new Snapshot()
      await addDoc('plain.tex', 'plain')
      await addDoc('commented.tex', 'one two', {
        ranges: { comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }] },
      })
      const { operations } = await build({ upserts, maxBytes: bytes - 1 })
      expect(describeOps(operations)).to.deep.equal([
        'remove plain.tex',
        'add plain.tex',
        'edit commented.tex',
      ])
    })

    it('keeps the comments and tracked changes of a doc it replaces by hash', async function () {
      const ts = '2026-01-01T00:00:00.000Z'
      const userId = '65b9d7fb2a1b2c3d4e5f6a70'
      const ranges = {
        comments: [
          { id: 'gone', ranges: [{ pos: 0, length: 3 }] },
          { id: 'kept', ranges: [{ pos: 4, length: 3 }] },
        ],
        trackedChanges: [
          {
            range: { pos: 8, length: 3 },
            tracking: { type: 'insert', userId, ts },
          },
        ],
      }
      const pulled = `bbb ccc ddd ${'x'.repeat(2000)}`
      const { operations } = await buildOverBudget(
        () => addDoc('main.tex', 'aaa bbb ccc ddd', { ranges }),
        [await text('main.tex', pulled)]
      )
      expect(describeOps(operations)).to.deep.equal([
        'remove main.tex',
        'add main.tex',
      ])
      // The snapshot's own doc is as it was, for a rebuild to start from.
      expect(await contentAt('main.tex')).to.equal('aaa bbb ccc ddd')
      expect(head.getFile('main.tex')!.getComments().toRaw()).to.deep.equal(
        ranges.comments
      )

      apply(operations)
      expect(await contentAt('main.tex')).to.equal(pulled)
      const file = head.getFile('main.tex')!
      expect(file.getComments().toRaw()).to.deep.equal([
        { id: 'gone', ranges: [] },
        { id: 'kept', ranges: [{ pos: 0, length: 3 }] },
      ])
      expect(file.getTrackedChanges().toRaw()).to.deep.equal([
        {
          range: { pos: 4, length: 3 },
          tracking: { type: 'insert', userId, ts },
        },
      ])
    })

    it('keeps the text of a tracked delete in a doc it replaces by hash', async function () {
      const tracking = {
        type: 'delete',
        userId: '65b9d7fb2a1b2c3d4e5f6a70',
        ts: '2026-01-01T00:00:00.000Z',
      }
      const trackedChanges = [{ range: { pos: 4, length: 4 }, tracking }]
      const pulled = `aaa ccc ${'x'.repeat(2000)}`
      const { operations } = await buildOverBudget(
        () =>
          addDoc('main.tex', 'aaa bbb ccc', {
            ranges: { comments: [], trackedChanges },
          }),
        [await text('main.tex', pulled)]
      )
      expect(describeOps(operations)).to.deep.equal([
        'remove main.tex',
        'add main.tex',
      ])

      apply(operations)
      expect(await contentAt('main.tex')).to.equal(
        `aaa bbb ccc ${'x'.repeat(2000)}`
      )
      const file = head.getFile('main.tex')!
      expect(file.getContent({ filterTrackedDeletes: true })).to.equal(pulled)
      expect(file.getTrackedChanges().toRaw()).to.deep.equal(trackedChanges)
    })

    it('keeps the root doc flag of a doc it replaces by hash', async function () {
      const { operations } = await buildOverBudget(
        () => addDoc('main.tex', 'one', { metadata: { main: true } }),
        [await text('main.tex', `one ${'x'.repeat(2000)}`)]
      )
      expect(describeOps(operations)).to.deep.equal([
        'remove main.tex',
        'add main.tex',
      ])
      apply(operations)
      expect(head.getPathnameWithDocFlag('main')).to.equal('main.tex')
    })

    it('refuses a change that will not fit even by hash', async function () {
      await addDoc('main.tex', 'one')
      await expect(
        build({ upserts: [await text('main.tex', 'two')], maxBytes: 10 })
      ).to.be.rejectedWith(SyncTooLargeError)
    })
  })

  describe('memory', function () {
    it('leaves the docs it edits unloaded in the snapshot', async function () {
      await addDoc('main.tex', 'one two')
      await build({ upserts: [await text('main.tex', 'one two three')] })
      expect(head.getFile('main.tex')!.toRaw()).to.have.property('hash')
    })

    it('replaces edits by hash as it builds them, not once all are built', async function () {
      const upserts: SyncUpsert[] = []
      for (let i = 0; i < 12; i++) {
        await addDoc(`doc${i}.tex`, `doc ${i}`)
        upserts.push(await text(`doc${i}.tex`, `doc ${i} ${'x'.repeat(1000)}`))
      }
      const events: string[] = []
      const putString = blobStore.putString.bind(blobStore)
      blobStore.putString = async (content: string) => {
        events.push('store')
        return await putString(content)
      }

      await build({
        upserts,
        maxBytes: 5000,
        diff: (before, after) => {
          events.push('diff')
          return computeDiffs(before, after)
        },
      })

      // At about 1.1 KB an edit, the fifth is past the budget and is replaced,
      // which stores a doc, before the last edits are diffed.
      expect(events).to.include('store')
      expect(events.indexOf('store')).to.be.lessThan(events.lastIndexOf('diff'))
    })

    it('edits a doc that took edits from others since it was read', async function () {
      await addDoc('main.tex', 'one two')
      await build({ upserts: [await text('main.tex', 'one two three')] })
      // A change landing first, applied as the commit loop does.
      apply([
        Operation.editFile(
          'main.tex',
          new TextOperation().insert('zero ').retain(7)
        ),
      ])

      const { operations } = await build({
        upserts: [await text('main.tex', 'one two three')],
      })
      apply(operations)
      expect(await contentAt('main.tex')).to.equal('one two three')
    })

    it('fails with the first error, leaving no other failure unhandled', async function () {
      const upserts: SyncUpsert[] = []
      for (let i = 0; i < 8; i++) {
        await addDoc(`doc${i}.tex`, `doc ${i}`)
        upserts.push(await text(`doc${i}.tex`, `new ${i}`))
      }
      await expect(
        build({
          upserts,
          diff: (before, after) => {
            if (before === 'doc 2' || before === 'doc 4') {
              throw new Error(`cannot diff ${before}`)
            }
            return computeDiffs(before, after)
          },
        })
      ).to.be.rejectedWith('cannot diff doc 2')
    })
  })
})
