import { expect, describe, beforeEach, it } from 'vitest'
import {
  buildRestoreFileOperations,
  buildRestoreProjectOperations,
  buildAddRestoredFileOperations,
} from '../../lib/build_restore_operations.ts'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'
import AddFileOperation from '../../lib/operation/add_file_operation.ts'
import EditFileOperation from '../../lib/operation/edit_file_operation.ts'
import MoveFileOperation from '../../lib/operation/move_file_operation.ts'
import SetFileMetadataOperation from '../../lib/operation/set_file_metadata_operation.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'
import { RestoreTooLargeError } from '../../lib/errors.ts'
import type { FileMetadata } from '../../lib/types.ts'

export type FlagState = 'none' | 'main' | 'mainBib' | 'both'

describe('buildRestoreFileOperations', function () {
  let blobStore: InMemoryBlobStore
  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
  })

  /**
   * A file held by the hash of a blob, as a snapshot read out of history holds one.
   */
  async function doc(content: string, metadata?: FileMetadata): Promise<File> {
    const blob = await blobStore.putString(content)
    return File.createLazyFromBlobs(blob, undefined, metadata)
  }

  async function binary(
    content: string,
    metadata?: FileMetadata
  ): Promise<File> {
    const blob = await blobStore.putBinary(content)
    return File.createLazyFromBlobs(blob, undefined, metadata)
  }

  describe('the dispatch', function () {
    it('adds a file the project no longer has', async function () {
      const { operations, status } = await buildRestoreFileOperations({
        liveFile: null,
        targetFile: await doc('back'),
        pathname: 'back.tex',
        blobStore,
      })
      expect(status).to.equal('applied')
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(AddFileOperation)
    })

    it('edits a doc both versions have', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('now'),
        targetFile: await doc('then'),
        pathname: 'main.tex',
        blobStore,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(EditFileOperation)
    })

    it('replaces a binary file', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await binary('now'),
        targetFile: await binary('then'),
        pathname: 'logo.png',
        blobStore,
      })
      expect(operations).to.have.length(2)
      expect(operations[0]).to.be.an.instanceof(MoveFileOperation)
      expect(operations[1]).to.be.an.instanceof(AddFileOperation)
    })

    it('replaces a doc that has become a binary file', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await binary('bytes'),
        targetFile: await doc('text'),
        pathname: 'thing.dat',
        blobStore,
      })
      expect(operations).to.have.length(2)
      expect(operations[0]).to.be.an.instanceof(MoveFileOperation)
      expect(operations[1]).to.be.an.instanceof(AddFileOperation)
    })

    it('replaces a binary file that has become a doc', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('text'),
        targetFile: await binary('bytes'),
        pathname: 'thing.dat',
        blobStore,
      })
      expect(operations).to.have.length(2)
      expect(operations[0]).to.be.an.instanceof(MoveFileOperation)
      expect(operations[1]).to.be.an.instanceof(AddFileOperation)
    })

    it('reports nothing to do where the versions agree', async function () {
      const { operations, status } = await buildRestoreFileOperations({
        liveFile: await doc('same'),
        targetFile: await doc('same'),
        pathname: 'main.tex',
        blobStore,
      })
      expect(operations).to.deep.equal([])
      expect(status).to.equal('noop')
    })

    it('settles an unchanged file without reading it', async function () {
      await buildRestoreFileOperations({
        liveFile: await doc('same'),
        targetFile: await doc('same'),
        pathname: 'main.tex',
        blobStore,
      })
      expect(blobStore.reads).to.deep.equal([])
    })

    it('writes only the metadata where only the metadata differs', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await binary('bytes', {
          provider: 'url',
          url: 'http://example.com/a.png',
        }),
        targetFile: await binary('bytes'),
        pathname: 'a.png',
        blobStore,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(SetFileMetadataOperation)
    })
  })

  describe('the root doc and main bibliography flags', function () {
    it('leaves a flag alone when restoring one file', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('now', { main: true }),
        targetFile: await doc('then'),
        pathname: 'main.tex',
        blobStore,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(EditFileOperation)
    })

    it('does not claim a flag the restored file used to carry', async function () {
      // Otherwise the project would have two files claiming to be the root doc.
      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('one'),
        targetFile: await doc('one then', { main: true }),
        pathname: 'one.tex',
        blobStore,
      })
      const setMetadata = operations.filter(
        operation => operation instanceof SetFileMetadataOperation
      )
      expect(setMetadata).to.deep.equal([])
    })

    it('leaves the metadata of an imported file alone', async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: null,
        targetFile: await binary('bytes', {
          provider: 'url',
          url: 'http://x',
        }),
        pathname: 'a.png',
        blobStore,
      })
      const operation = operations[0]
      if (!(operation instanceof AddFileOperation)) {
        expect.fail('expected an AddFileOperation')
        return
      }
      expect(operation.getFile().getMetadata()).to.deep.equal({
        provider: 'url',
        url: 'http://x',
      })
    })

    it("drops a live flag where the target isn't a plain doc", async function () {
      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('one', { main: true }),
        targetFile: await doc('one', {
          importedAt: '2021-01-01T00:00:00.000Z',
        }),
        pathname: 'main.tex',
        blobStore,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(SetFileMetadataOperation)
      expect(
        // @ts-expect-error SetFileMetadataOperation carries metadata
        operations[0].getMetadata()
      ).to.deep.equal({ importedAt: '2021-01-01T00:00:00.000Z' })
    })

    const FLAG_METADATA: Record<FlagState, FileMetadata> = {
      none: {},
      main: { main: true },
      mainBib: { mainBibliography: true },
      both: { main: true, mainBibliography: true },
    }

    const FLAG_STATES: FlagState[] = ['none', 'main', 'mainBib', 'both']

    const hasMain = (state: FlagState) => state === 'main' || state === 'both'
    const hasMainBib = (state: FlagState) =>
      state === 'mainBib' || state === 'both'

    function resultMetadata(
      operations: import('../../lib/operation/index.ts').default[],
      liveMetadata: FileMetadata
    ): FileMetadata {
      const set = operations.find(
        operation => operation instanceof SetFileMetadataOperation
      )
      if (set instanceof SetFileMetadataOperation) return set.getMetadata()
      return liveMetadata
    }

    for (const live of FLAG_STATES) {
      for (const target of FLAG_STATES) {
        const resultMain = hasMain(live)
        const resultMainBib = hasMainBib(live) && hasMainBib(target)
        const result: FlagState =
          resultMain && resultMainBib
            ? 'both'
            : resultMain
              ? 'main'
              : resultMainBib
                ? 'mainBib'
                : 'none'

        it(`resolves live ${live} / target ${target} to ${result}`, async function () {
          const { operations } = await buildRestoreFileOperations({
            liveFile: await doc('one', FLAG_METADATA[live]),
            targetFile: await doc('one', FLAG_METADATA[target]),
            pathname: 'main.tex',
            blobStore,
          })
          expect(resultMetadata(operations, FLAG_METADATA[live])).to.deep.equal(
            FLAG_METADATA[result]
          )
        })
      }
    }
  })

  describe('comments', function () {
    it('rewrites comments on a file added at a pathname nothing lives at', async function () {
      // e.g. main.tex was renamed to main-backup.tex and then restored: the
      // pathname is free, but its comment ids still belong to main-backup.tex.
      const ranges = {
        comments: [
          { id: 'c1', ranges: [{ pos: 0, length: 3 }] },
          { id: 'c2', ranges: [{ pos: 4, length: 3 }] },
        ],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreFileOperations({
        liveFile: null,
        targetFile: File.createLazyFromBlobs(content, rangesBlob),
        pathname: 'main.tex',
        commentRewrite: {
          commentIdMap: new Map([['c1', 'c3']]),
          dropCommentIds: new Set(['c2']),
        },
        blobStore,
      })

      expect(operations).to.have.length(1)
      const file = expectAddFileOperation(operations[0]).getFile()
      const writtenRanges = await blobStore.getObject(
        file.getRangesHash() as string
      )
      expect(writtenRanges).to.deep.equal({
        comments: [{ id: 'c3', ranges: [{ pos: 0, length: 3 }] }],
        trackedChanges: [],
      })
    })

    it('rewrites comments on a doc that replaces a binary file', async function () {
      const ranges = {
        comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreFileOperations({
        liveFile: await binary('bytes'),
        targetFile: File.createLazyFromBlobs(content, rangesBlob),
        pathname: 'thing.dat',
        commentRewrite: { commentIdMap: new Map([['c1', 'c2']]) },
        blobStore,
      })

      expect(operations).to.have.length(2)
      const file = expectAddFileOperation(operations[1]).getFile()
      const writtenRanges = await blobStore.getObject(
        file.getRangesHash() as string
      )
      expect(writtenRanges).to.deep.equal({
        comments: [{ id: 'c2', ranges: [{ pos: 0, length: 3 }] }],
        trackedChanges: [],
      })
    })

    it('still owes a rewrite where the content and ranges already match the target', async function () {
      // Whether a comment is dropped depends on its chat thread, not the file,
      // so matching hashes do not settle it.
      const ranges = {
        comments: [
          { id: 'c1', ranges: [{ pos: 0, length: 3 }] },
          { id: 'c2', ranges: [{ pos: 4, length: 3 }] },
        ],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations, status } = await buildRestoreFileOperations({
        liveFile: File.createLazyFromBlobs(content, rangesBlob),
        targetFile: File.createLazyFromBlobs(content, rangesBlob),
        pathname: 'main.tex',
        commentRewrite: { dropCommentIds: new Set(['c2']) },
        blobStore,
      })

      expect(status).to.equal('applied')
      const raw = operations.map(operation => operation.toRaw())
      expect(raw).to.deep.equal([{ pathname: 'main.tex', deleteComment: 'c2' }])
    })

    it('passes a re-keying through to the file it names', async function () {
      const ranges = {
        comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreFileOperations({
        liveFile: await doc('one two'),
        targetFile: File.createLazyFromBlobs(content, rangesBlob),
        pathname: 'main.tex',
        commentRewrite: { commentIdMap: new Map([['c1', 'c2']]) },
        blobStore,
      })

      const raw = operations.map(operation => operation.toRaw())
      expect(raw).to.deep.equal([
        {
          pathname: 'main.tex',
          commentId: 'c2',
          ranges: [{ pos: 0, length: 3 }],
        },
      ])
    })
  })
})

describe('buildRestoreProjectOperations', function () {
  let blobStore: InMemoryBlobStore
  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
  })

  async function doc(content: string, metadata?: FileMetadata): Promise<File> {
    const blob = await blobStore.putString(content)
    return File.createLazyFromBlobs(blob, undefined, metadata)
  }

  function snapshot(files: Record<string, File>): Snapshot {
    const result = new Snapshot()
    for (const [pathname, file] of Object.entries(files)) {
      result.addFile(pathname, file)
    }
    return result
  }

  async function binary(
    content: string,
    metadata?: FileMetadata
  ): Promise<File> {
    const blob = await blobStore.putBinary(content)
    return File.createLazyFromBlobs(blob, undefined, metadata)
  }

  function metadataFor(
    pathname: string,
    operations: import('../../lib/operation/index.ts').default[],
    headMetadata: FileMetadata
  ): FileMetadata {
    const add = operations.find(
      operation =>
        operation instanceof AddFileOperation &&
        operation.getPathname() === pathname
    )
    if (add instanceof AddFileOperation) return add.getFile().getMetadata()

    const set = operations.find(
      operation =>
        operation instanceof SetFileMetadataOperation &&
        operation.getPathname() === pathname
    )
    if (set instanceof SetFileMetadataOperation) return set.getMetadata()

    return headMetadata
  }

  describe('the dispatch', function () {
    it('removes a file the restored version does not have', async function () {
      const { operations, status } = await buildRestoreProjectOperations({
        head: snapshot({ 'gone.tex': await doc('gone') }),
        target: snapshot({}),
        blobStore,
      })
      expect(status).to.equal('applied')
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(MoveFileOperation)
      expect((operations[0] as MoveFileOperation).isRemoveFile()).to.be.true
    })

    it('replaces a file whose type changed even where its bytes happen to match', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'thing.dat': await binary('same') }),
        target: snapshot({ 'thing.dat': await doc('same') }),
        blobStore,
      })
      expect(operations).to.have.length(2)
      expect(operations[0]).to.be.an.instanceof(MoveFileOperation)
      expect(operations[1]).to.be.an.instanceof(AddFileOperation)
    })
  })

  describe('memory', function () {
    it('leaves the docs it edits unloaded in the live snapshot', async function () {
      const head = snapshot({ 'main.tex': await doc('one two three') })
      await buildRestoreProjectOperations({
        head,
        target: snapshot({ 'main.tex': await doc('one two') }),
        blobStore,
      })
      expect(head.getFile('main.tex')!.toRaw()).to.have.property('hash')
    })
  })

  describe('ordering', function () {
    it('removes before adding, so a file can become a folder', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ a: await doc('a file') }),
        target: snapshot({ 'a/b.tex': await doc('a file below a folder') }),
        blobStore,
      })
      expect(
        operations.map(operation => [
          operation.constructor.name,
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
        ])
      ).to.deep.equal([
        ['MoveFileOperation', 'a'],
        ['AddFileOperation', 'a/b.tex'],
      ])
    })

    it('removes before adding, so a folder can become a file', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'a/b.tex': await doc('below') }),
        target: snapshot({ a: await doc('a file') }),
        blobStore,
      })
      expect(
        operations.map(operation => [
          operation.constructor.name,
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
        ])
      ).to.deep.equal([
        ['MoveFileOperation', 'a/b.tex'],
        ['AddFileOperation', 'a'],
      ])
    })
  })

  describe('the root doc and main bibliography flags', function () {
    it('puts a flag back where the restored version had it', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'one.tex': await doc('one', { main: true }),
          'two.tex': await doc('two'),
        }),
        target: snapshot({
          'one.tex': await doc('one'),
          'two.tex': await doc('two', { main: true }),
        }),
        blobStore,
      })
      expect(
        operations.map(operation => [
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
          // @ts-expect-error and each is a SetFileMetadataOperation
          operation.getMetadata(),
        ])
      ).to.deep.equal([
        ['one.tex', {}],
        ['two.tex', { main: true }],
      ])
    })

    it('drops the live flag where the restored version records none', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'one.tex': await doc('one', { main: true }) }),
        target: snapshot({ 'one.tex': await doc('one') }),
        blobStore,
      })
      expect(
        operations.map(operation => [
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
          // @ts-expect-error and each is a SetFileMetadataOperation
          operation.getMetadata(),
        ])
      ).to.deep.equal([['one.tex', {}]])
    })

    it('drops a flag whose carrier the restore removes', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'one.tex': await doc('one', { main: true }),
          'two.tex': await doc('two'),
        }),
        target: snapshot({ 'two.tex': await doc('two') }),
        blobStore,
      })
      const metadata = operations.map(operation => [
        // @ts-expect-error each of these carries a pathname
        operation.getPathname(),
        operation.constructor.name,
      ])
      expect(metadata).to.deep.equal([['one.tex', 'MoveFileOperation']])
    })

    it("restores a file's own recorded metadata as-is, dropping a live flag it doesn't share", async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'main.tex': await doc('one', { main: true }) }),
        target: snapshot({
          'main.tex': await doc('one', {
            importedAt: '2021-01-01T00:00:00.000Z',
          }),
        }),
        blobStore,
      })
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(SetFileMetadataOperation)
      expect(
        // @ts-expect-error SetFileMetadataOperation carries metadata
        operations[0].getMetadata()
      ).to.deep.equal({ importedAt: '2021-01-01T00:00:00.000Z' })
    })

    it('restores metadata exactly as the target snapshot recorded it, regardless of file kind', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'main.tex': await doc('a', { main: true }),
          'ref.bib': await doc('b', { mainBibliography: true }),
          'image.png': await binary('c', {}),
        }),
        target: snapshot({
          'main.tex': await binary('a2', { provider: 'url', url: 'http://x' }),
          'ref.bib': await doc('b2'),
          'image.png': await doc('c2', { main: true }),
        }),
        blobStore,
      })

      expect(metadataFor('main.tex', operations, { main: true })).to.deep.equal(
        { provider: 'url', url: 'http://x' }
      )
      expect(
        metadataFor('ref.bib', operations, { mainBibliography: true })
      ).to.deep.equal({})
      expect(metadataFor('image.png', operations, {})).to.deep.equal({
        main: true,
      })
    })
  })

  describe('the size limit', function () {
    it('leaves a restore that fits as edits', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'a.tex': await doc('one'),
          'b.tex': await doc('two'),
        }),
        target: snapshot({
          'a.tex': await doc('ONE'),
          'b.tex': await doc('TWO'),
        }),
        maxBytes: 10_000,
        blobStore,
      })
      expect(
        operations.every(operation => operation instanceof EditFileOperation)
      ).to.be.true
    })

    it('trades the heaviest edit for a replacement', async function () {
      const big = 'x'.repeat(400)
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'small.tex': await doc('one'),
          'big.tex': await doc('a'.repeat(400)),
        }),
        target: snapshot({
          'small.tex': await doc('two'),
          'big.tex': await doc(big),
        }),
        // Enough for the small edit and a replacement, not for both edits.
        maxBytes: 300,
        blobStore,
      })

      const byPathname = new Map(
        operations.map(operation => [
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
          operation.constructor.name,
        ])
      )
      expect(byPathname.get('small.tex')).to.equal('EditFileOperation')
      expect(byPathname.get('big.tex')).to.equal('AddFileOperation')
    })

    it('measures the size limit in bytes, not in JS string length', async function () {
      // One JS string character, three bytes on the wire.
      const big = '☀'.repeat(300)
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({
          'small.tex': await doc('one'),
          'big.tex': await doc('★'.repeat(300)),
        }),
        target: snapshot({
          'small.tex': await doc('two'),
          'big.tex': await doc(big),
        }),
        // Below the edit's UTF-8 byte size, but above its JS string length.
        maxBytes: 500,
        blobStore,
      })

      const byPathname = new Map(
        operations.map(operation => [
          // @ts-expect-error each of these carries a pathname
          operation.getPathname(),
          operation.constructor.name,
        ])
      )
      expect(byPathname.get('small.tex')).to.equal('EditFileOperation')
      expect(byPathname.get('big.tex')).to.equal('AddFileOperation')
    })

    it('keeps the document flags of an edit it trades away', async function () {
      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'main.tex': await doc('a'.repeat(400)) }),
        target: snapshot({
          'main.tex': await doc('x'.repeat(400), { main: true }),
        }),
        // Between what the edit weighs, which carries the 400 characters it
        // changes, and what naming the same file by hash weighs.
        maxBytes: 300,
        blobStore,
      })

      const add = operations.find(
        operation => operation instanceof AddFileOperation
      )
      if (!(add instanceof AddFileOperation)) {
        expect.fail('expected the edit to be traded for a replacement')
        return
      }
      expect(add.getFile().getMetadata()).to.deep.equal({ main: true })
    })

    it('keeps the comment rewrite of an edit it trades away', async function () {
      const ranges = {
        comments: [{ id: 'c1', ranges: [{ pos: 0, length: 1 }] }],
      }
      const content = await blobStore.putString('x'.repeat(400))
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'main.tex': await doc('a'.repeat(400)) }),
        target: snapshot({
          'main.tex': File.createLazyFromBlobs(content, rangesBlob),
        }),
        commentRewrites: new Map([
          ['main.tex', { commentIdMap: new Map([['c1', 'c2']]) }],
        ]),
        // Between what the edit weighs, which carries the 400 characters it
        // changes, and what naming the same file by hash weighs.
        maxBytes: 300,
        blobStore,
      })

      const add = expectAddFileOperation(
        operations.find(operation => operation instanceof AddFileOperation)
      )
      const writtenRanges = await blobStore.getObject(
        add.getFile().getRangesHash() as string
      )
      expect(writtenRanges).to.deep.equal({
        comments: [{ id: 'c2', ranges: [{ pos: 0, length: 1 }] }],
        trackedChanges: [],
      })
    })

    it('refuses a restore that will not fit even by hash', async function () {
      // chai 3 has no chai-as-promised here.
      let err
      try {
        await buildRestoreProjectOperations({
          head: snapshot({ 'a.tex': await doc('one') }),
          target: snapshot({ 'a.tex': await doc('two') }),
          maxBytes: 1,
          blobStore,
        })
      } catch (caught) {
        err = caught
      }
      expect(err).to.be.an.instanceof(RestoreTooLargeError)
    })
  })

  describe('comments', function () {
    it('rewrites comments on a file added at a pathname nothing lives at', async function () {
      const ranges = {
        comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({}),
        target: snapshot({
          'main.tex': File.createLazyFromBlobs(content, rangesBlob),
        }),
        commentRewrites: new Map([
          ['main.tex', { commentIdMap: new Map([['c1', 'c2']]) }],
        ]),
        blobStore,
      })

      expect(operations).to.have.length(1)
      const file = expectAddFileOperation(operations[0]).getFile()
      const writtenRanges = await blobStore.getObject(
        file.getRangesHash() as string
      )
      expect(writtenRanges).to.deep.equal({
        comments: [{ id: 'c2', ranges: [{ pos: 0, length: 3 }] }],
        trackedChanges: [],
      })
    })

    it('rewrites the comments of the file it names', async function () {
      const ranges = {
        comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)

      const { operations } = await buildRestoreProjectOperations({
        head: snapshot({ 'main.tex': await doc('one two') }),
        target: snapshot({
          'main.tex': File.createLazyFromBlobs(content, rangesBlob),
        }),
        commentRewrites: new Map([
          ['main.tex', { commentIdMap: new Map([['c1', 'c2']]) }],
        ]),
        blobStore,
      })

      const raw = operations.map(operation => operation.toRaw())
      expect(raw).to.deep.equal([
        {
          pathname: 'main.tex',
          commentId: 'c2',
          ranges: [{ pos: 0, length: 3 }],
        },
      ])
    })

    it('still owes a rewrite where the content and ranges already match the target', async function () {
      // Whether a comment is dropped depends on its chat thread, not the file,
      // so matching hashes do not settle it.
      const ranges = {
        comments: [
          { id: 'c1', ranges: [{ pos: 0, length: 3 }] },
          { id: 'c2', ranges: [{ pos: 4, length: 3 }] },
        ],
      }
      const content = await blobStore.putString('one two')
      const rangesBlob = await blobStore.putObject(ranges)
      const file = () => File.createLazyFromBlobs(content, rangesBlob)

      const { operations, status } = await buildRestoreProjectOperations({
        head: snapshot({ 'main.tex': file() }),
        target: snapshot({ 'main.tex': file() }),
        commentRewrites: new Map([
          ['main.tex', { dropCommentIds: new Set(['c2']) }],
        ]),
        blobStore,
      })

      expect(status).to.equal('applied')
      const raw = operations.map(operation => operation.toRaw())
      expect(raw).to.deep.equal([{ pathname: 'main.tex', deleteComment: 'c2' }])
    })
  })
})

describe('buildAddRestoredFileOperations', function () {
  let blobStore: InMemoryBlobStore
  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
  })

  async function doc(
    content: string,
    ranges?: object,
    metadata?: FileMetadata
  ): Promise<File> {
    const blob = await blobStore.putString(content)
    const rangesBlob = ranges ? await blobStore.putObject(ranges) : undefined
    return File.createLazyFromBlobs(blob, rangesBlob, metadata)
  }

  function snapshot(files: Record<string, File> = {}): Snapshot {
    const result = new Snapshot()
    for (const [pathname, file] of Object.entries(files)) {
      result.addFile(pathname, file)
    }
    return result
  }

  it('adds the file at the pathname it was given', async function () {
    const { operations, status } = await buildAddRestoredFileOperations({
      file: await doc('restored'),
      pathname: 'back.tex',
      head: snapshot(),
      blobStore,
    })
    expect(status).to.equal('applied')
    expect(operations).to.have.length(1)
    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    expect(operation.getPathname()).to.equal('back.tex')
  })

  it('strips a flag the project already has a carrier for', async function () {
    const { operations } = await buildAddRestoredFileOperations({
      file: await doc('restored', undefined, {
        main: true,
        mainBibliography: true,
      }),
      pathname: 'back.tex',
      head: snapshot({
        'main.tex': await doc('current', undefined, { main: true }),
        'refs.bib': await doc('current', undefined, {
          mainBibliography: true,
        }),
      }),
      blobStore,
    })
    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    expect(operation.getFile().getMetadata()).to.deep.equal({})
  })

  it('keeps a flag the project has no carrier for', async function () {
    const { operations } = await buildAddRestoredFileOperations({
      file: await doc('restored', undefined, {
        main: true,
        mainBibliography: true,
      }),
      pathname: 'back.tex',
      head: snapshot({ 'other.tex': await doc('current') }),
      blobStore,
    })
    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    expect(operation.getFile().getMetadata()).to.deep.equal({
      main: true,
      mainBibliography: true,
    })
  })

  it('keeps the ranges of the version it came from', async function () {
    const ranges = {
      comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    }
    const file = await doc('one two', ranges)

    const { operations } = await buildAddRestoredFileOperations({
      file,
      pathname: 'back.tex',
      head: snapshot(),
      blobStore,
    })

    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    expect(operation.getFile().getHash()).to.equal(file.getHash())
    expect(operation.getFile().getRangesHash()).to.equal(file.getRangesHash())
    expect(blobStore.reads).to.deep.equal([])
  })

  it('writes new ranges where a comment id has to change', async function () {
    const ranges = {
      comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    }
    const file = await doc('one two', ranges)
    // Read up front: re-keying loads the file, replacing its original hashes.
    const contentHash = file.getHash()
    const originalRangesHash = file.getRangesHash()

    const { operations } = await buildAddRestoredFileOperations({
      file,
      pathname: 'back.tex',
      head: snapshot(),
      commentRewrite: { commentIdMap: new Map([['c1', 'c2']]) },
      blobStore,
    })

    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    const rangesHash = operation.getFile().getRangesHash()
    if (rangesHash == null) {
      expect.fail('expected the copy to have its own ranges')
      return
    }
    expect(rangesHash).to.not.equal(originalRangesHash)
    expect(JSON.parse(await blobStore.getString(rangesHash))).to.deep.equal({
      comments: [{ id: 'c2', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    })
    expect(operation.getFile().getHash()).to.equal(contentHash)
  })

  it('re-keys the same way on a second attempt', async function () {
    // Every rebase attempt re-reads the same snapshot, and the first attempt
    // leaves its file loaded.
    const ranges = {
      comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    }
    const file = await doc('one two', ranges)
    const args = {
      file,
      pathname: 'back.tex',
      head: snapshot(),
      commentRewrite: { commentIdMap: new Map([['c1', 'c2']]) },
      blobStore,
    }

    const first = await buildAddRestoredFileOperations(args)
    const second = await buildAddRestoredFileOperations(args)

    expect(second.operations[0].toRaw()).to.deep.equal(
      first.operations[0].toRaw()
    )
  })

  it('leaves the version it came from alone', async function () {
    // Every retry re-reads this snapshot, so re-keying it in place would give
    // later attempts comment ids the version never held.
    const ranges = {
      comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    }
    const file = await doc('one two', ranges)

    await buildAddRestoredFileOperations({
      file,
      pathname: 'back.tex',
      head: snapshot(),
      commentRewrite: { commentIdMap: new Map([['c1', 'c2']]) },
      blobStore,
    })

    const data = await file.clone().loadEager(blobStore)
    expect(
      data
        .getComments()
        .toArray()
        .map(comment => comment.id)
    ).to.deep.equal(['c1'])
  })

  it('leaves out a comment it was told to drop', async function () {
    const ranges = {
      comments: [{ id: 'c1', ranges: [{ pos: 0, length: 3 }] }],
      trackedChanges: [],
    }
    const { operations } = await buildAddRestoredFileOperations({
      file: await doc('one two', ranges),
      pathname: 'back.tex',
      head: snapshot(),
      commentRewrite: { dropCommentIds: new Set(['c1']) },
      blobStore,
    })

    const operation = operations[0]
    if (!(operation instanceof AddFileOperation)) {
      expect.fail('expected an AddFileOperation')
      return
    }
    expect(operation.getFile().getRangesHash()).to.be.undefined
  })

  it('reports nothing to do where the version held no such file', async function () {
    const { operations, status } = await buildAddRestoredFileOperations({
      file: null,
      pathname: 'back.tex',
      head: snapshot(),
      blobStore,
    })
    expect(operations).to.deep.equal([])
    expect(status).to.equal('noop')
  })
})

function expectAddFileOperation(operation: unknown): AddFileOperation {
  if (!(operation instanceof AddFileOperation)) {
    throw new Error('expected an AddFileOperation')
  }
  return operation
}
