import { expect, describe, beforeEach, it } from 'vitest'
import { buildAppendContentOperations } from '../../lib/build_append_content_operations.ts'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import AddFileOperation from '../../lib/operation/add_file_operation.ts'
import EditFileOperation from '../../lib/operation/edit_file_operation.ts'
import TextOperation from '../../lib/operation/text_operation.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'

const TS = new Date('2026-07-10T00:00:00.000Z')
const TRACKING = { userId: 'user-1', ts: TS }
const PATHNAME = 'references.bib'

describe('buildAppendContentOperations', function () {
  let blobStore: InMemoryBlobStore
  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
  })

  it('creates a doc holding the content when the pathname is free', async function () {
    const { operations, status } = await buildAppendContentOperations({
      file: null,
      pathname: PATHNAME,
      content: '@article{a,}\n',
      blobStore,
    })
    expect(status).to.equal('applied')
    expect(operations).to.have.length(1)
    expect(operations[0]).to.be.an.instanceof(AddFileOperation)
  })

  it('inserts at the end of an existing doc', async function () {
    const file = File.fromString('@article{a,}\n')
    const { operations, status } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '@article{b,}\n',
      blobStore,
    })
    expect(status).to.equal('applied')
    expect(operations).to.have.length(1)
    const operation = operations[0]
    if (!(operation instanceof EditFileOperation)) {
      expect.fail('expected an EditFileOperation')
      return
    }
    expect(operation.getPathname()).to.equal(PATHNAME)
    operation.applyTo(makeSnapshot(file))
    expect(file.getContent()).to.equal('@article{a,}\n@article{b,}\n')
  })

  it('does not read the content of the doc it appends to', async function () {
    blobStore = new InMemoryBlobStore({ allowReads: false })
    const blob = await blobStore.putString('@article{a,}\n')
    const file = File.createLazyFromBlobs(blob)
    const { operations, status } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '@article{b,}\n',
      blobStore,
    })
    expect(status).to.equal('applied')
    expect(operations[0]).to.be.an.instanceof(EditFileOperation)
  })

  it('accounts for operations already pending on the file', async function () {
    blobStore = new InMemoryBlobStore({ allowReads: false })
    const blob = await blobStore.putString('@article{a,}\n')
    const file = File.createLazyFromBlobs(blob)
    // As commitChange leaves it after replaying a concurrent change before a
    // retry: the edit is buffered without resolving the blob.
    file.edit(
      new TextOperation()
        .retain(file.getStringLength() as number)
        .insert('@article{b,}\n')
    )

    const { operations, status } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '@article{c,}\n',
      blobStore,
    })
    expect(status).to.equal('applied')
    const operation = operations[0]
    if (!(operation instanceof EditFileOperation)) {
      expect.fail('expected an EditFileOperation')
      return
    }
    operation.applyTo(makeSnapshot(file))

    blobStore.allowReads = true
    await file.load('eager', blobStore)
    expect(file.getContent()).to.equal(
      '@article{a,}\n@article{b,}\n@article{c,}\n'
    )
  })

  it('leaves the metadata of an existing doc alone', async function () {
    const file = File.fromString('@article{a,}\n', { main: true })
    const { operations } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '@article{b,}\n',
      metadata: { mainBibliography: true },
      blobStore,
    })
    expect(operations).to.have.length(1)
    const operation = operations[0]
    if (!(operation instanceof EditFileOperation)) {
      expect.fail('expected an EditFileOperation')
      return
    }
    operation.applyTo(makeSnapshot(file))
    expect(file.getMetadata()).to.deep.equal({ main: true })
  })

  it('records the appended content as a tracked insert', async function () {
    const file = File.fromString('@article{a,}\n')
    const { operations } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '@article{b,}\n',
      tracking: TRACKING,
      blobStore,
    })
    const operation = operations[0]
    if (!(operation instanceof EditFileOperation)) {
      expect.fail('expected an EditFileOperation')
      return
    }
    operation.applyTo(makeSnapshot(file))
    expect(file.getTrackedChanges().toRaw()).to.deep.equal([
      {
        range: {
          pos: '@article{a,}\n'.length,
          length: '@article{b,}\n'.length,
        },
        tracking: { type: 'insert', userId: 'user-1', ts: TS.toISOString() },
      },
    ])
  })

  it('inserts after tracked deletes at the end of the doc', async function () {
    const raw = {
      content: 'keep\ngone\n',
      trackedChanges: [
        {
          range: { pos: 'keep\n'.length, length: 'gone\n'.length },
          tracking: {
            type: 'delete' as const,
            userId: 'user-2',
            ts: TS.toISOString(),
          },
        },
      ],
    }
    const file = new File(StringFileData.fromRaw(raw))
    const { operations } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: 'added\n',
      blobStore,
    })
    const operation = operations[0]
    if (!(operation instanceof EditFileOperation)) {
      expect.fail('expected an EditFileOperation')
      return
    }
    operation.applyTo(makeSnapshot(file))
    expect(file.getContent()).to.equal('keep\ngone\nadded\n')
    expect(file.getContent({ filterTrackedDeletes: true })).to.equal(
      'keep\nadded\n'
    )
  })

  it('reports empty content as a noop', async function () {
    const file = File.fromString('@article{a,}\n')
    const { operations, status } = await buildAppendContentOperations({
      file,
      pathname: PATHNAME,
      content: '',
      blobStore,
    })
    expect(status).to.equal('noop')
    expect(operations).to.deep.equal([])
  })

  it('refuses to append to a file that is not editable', async function () {
    const blob = await blobStore.putBinary('\x00\x01binary')
    const file = File.createLazyFromBlobs(blob)
    let error
    try {
      await buildAppendContentOperations({
        file,
        pathname: PATHNAME,
        content: '@article{b,}\n',
        blobStore,
      })
    } catch (err) {
      error = err
    }
    expect(error).to.be.an.instanceof(File.NotEditableError)
  })
})

function makeSnapshot(file: File): Snapshot {
  const snapshot = new Snapshot()
  snapshot.addFile(PATHNAME, file)
  return snapshot
}
