import { expect, describe, beforeEach, it } from 'vitest'
import { listExportFiles } from '../../lib/snapshot_export_files.ts'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'

describe('listExportFiles', function () {
  let blobStore: InMemoryBlobStore
  let snapshot: Snapshot

  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
    snapshot = new Snapshot()
  })

  it('names a binary file by its hash', async function () {
    const blob = await blobStore.putBinary('\u0000bytes')
    snapshot.addFile('image.png', File.createLazyFromBlobs(blob))
    expect(await listExportFiles(snapshot, blobStore)).to.deep.equal([
      { pathname: 'image.png', hash: blob.getHash() },
    ])
  })

  it('names a doc without comments or tracked changes by its hash', async function () {
    const blob = await blobStore.putString('content')
    snapshot.addFile('main.tex', File.createLazyFromBlobs(blob))
    expect(await listExportFiles(snapshot, blobStore)).to.deep.equal([
      { pathname: 'main.tex', hash: blob.getHash() },
    ])
    expect(blobStore.reads).to.deep.equal([])
  })

  it('sends a doc with tracked deletes as its content without them', async function () {
    const blob = await blobStore.putString('keep gone keep')
    const ranges = await blobStore.putObject({
      trackedChanges: [
        {
          range: { pos: 5, length: 5 },
          tracking: {
            type: 'delete',
            userId: 'user',
            ts: '2025-01-01T00:00:00.000Z',
          },
        },
      ],
    })
    snapshot.addFile('main.tex', File.createLazyFromBlobs(blob, ranges))
    expect(await listExportFiles(snapshot, blobStore)).to.deep.equal([
      { pathname: 'main.tex', content: 'keep keep' },
    ])
  })

  it('sends a doc whose edits are not stored yet as its content', async function () {
    snapshot.addFile('main.tex', File.fromString('pending'))
    expect(await listExportFiles(snapshot, blobStore)).to.deep.equal([
      { pathname: 'main.tex', content: 'pending' },
    ])
  })

  it('lists files by pathname', async function () {
    snapshot.addFile('b.tex', File.fromString('b'))
    snapshot.addFile('a.tex', File.fromString('a'))
    const listed = await listExportFiles(snapshot, blobStore)
    expect(listed.map(file => file.pathname)).to.deep.equal(['a.tex', 'b.tex'])
  })
})
