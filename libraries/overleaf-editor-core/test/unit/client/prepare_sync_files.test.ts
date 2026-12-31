import { expect, describe, beforeEach, it } from 'vitest'
import { Readable } from 'node:stream'
import sinon from 'sinon'
import type { SinonStub } from 'sinon'
import OError from '@overleaf/o-error'
import { prepareSyncFiles } from '../../../lib/client/prepare_sync_files.ts'
import type { HistoryV1Client } from '../../../lib/client/client.ts'
import { blobHashFromBuffer } from '../../../lib/blob_utils.ts'
import File from '../../../lib/file.ts'
import Snapshot from '../../../lib/snapshot.ts'
import InMemoryBlobStore from '../support/in_memory_blob_store.ts'

const HISTORY_ID = '123'
const CONFIG = {
  textExtensions: ['tex', 'txt'],
  editableFilenames: ['makefile'],
  maxDocLength: 1000,
}

describe('prepareSyncFiles', function () {
  let client: {
    headBlob: SinonStub
    putBlobFromBuffer: SinonStub
    putBlobFromStream: SinonStub
  }
  let blobStore: InMemoryBlobStore
  let head: Snapshot
  let source: Map<string, Buffer>
  let opened: string[]
  let streamed: Map<string, Buffer>

  beforeEach(function () {
    streamed = new Map()
    client = {
      headBlob: sinon.stub().resolves(false),
      putBlobFromBuffer: sinon.stub().resolves(),
      putBlobFromStream: sinon
        .stub()
        .callsFake(
          async (historyId: string, hash: string, stream: Readable) => {
            streamed.set(hash, Buffer.concat(await stream.toArray()))
          }
        ),
    }
    blobStore = new InMemoryBlobStore()
    head = new Snapshot()
    source = new Map()
    opened = []
  })

  function given(pathname: string, content: string | Buffer) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content)
    source.set(pathname, buffer)
    return {
      pathname,
      hash: blobHashFromBuffer(buffer),
      byteLength: buffer.byteLength,
    }
  }

  function prepare({
    upserts = [],
    moves = [],
    collectRootDocCandidates,
    uploadTimeoutMs,
  }: {
    upserts?: Parameters<typeof prepareSyncFiles>[0]['upserts']
    moves?: Parameters<typeof prepareSyncFiles>[0]['moves']
    collectRootDocCandidates?: boolean
    uploadTimeoutMs?: number
  }) {
    return prepareSyncFiles({
      client: client as unknown as HistoryV1Client,
      historyId: HISTORY_ID,
      head,
      upserts,
      moves,
      openFile: async pathname => {
        opened.push(pathname)
        return Readable.from([source.get(pathname)!])
      },
      fileTypeConfig: CONFIG,
      blobStore,
      collectRootDocCandidates,
      uploadTimeoutMs,
    })
  }

  it('stores a text file as a doc', async function () {
    const { upserts } = await prepare({ upserts: [given('main.tex', 'hello')] })
    const blob = upserts[0].blob
    expect(blob.getStringLength()).to.equal(5)
    expect(await blobStore.getString(blob.getHash())).to.equal('hello')
  })

  it("turns a doc's line endings into \\n", async function () {
    const { upserts } = await prepare({
      upserts: [given('main.tex', 'one\r\ntwo\rthree\n')],
    })
    expect(await blobStore.getString(upserts[0].blob.getHash())).to.equal(
      'one\ntwo\nthree\n'
    )
  })

  it('streams a binary file history does not have, under its hash', async function () {
    const upsert = given('image.png', Buffer.from([0, 1, 2]))
    const { upserts } = await prepare({ upserts: [upsert] })
    expect(upserts[0].blob.getHash()).to.equal(upsert.hash)
    expect(upserts[0].blob.getByteLength()).to.equal(3)
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
    expect(client.putBlobFromStream).to.have.been.calledOnceWith(
      HISTORY_ID,
      upsert.hash,
      sinon.match.instanceOf(Readable),
      3
    )
    expect(streamed.get(upsert.hash)).to.deep.equal(Buffer.from([0, 1, 2]))
    expect(client.putBlobFromBuffer).not.to.have.been.called
  })

  it('gives a streamed file the upload time the caller asks for', async function () {
    await prepare({
      upserts: [given('image.png', Buffer.from([0, 1, 2]))],
      uploadTimeoutMs: 120_000,
    })
    expect(client.putBlobFromStream.firstCall.args[4]).to.deep.equal({
      timeoutMs: 120_000,
    })
  })

  it('fails where streaming a binary file fails, without trying again', async function () {
    const failure = new Error('upload failed')
    client.putBlobFromStream.rejects(failure)
    await expect(
      prepare({ upserts: [given('image.png', Buffer.from([0, 1, 2]))] })
    ).to.be.rejectedWith(failure)
    expect(client.putBlobFromStream).to.have.been.calledOnce
    expect(client.putBlobFromBuffer).not.to.have.been.called
  })

  it('refuses a hash that is not a blob hash before asking history', async function () {
    const { pathname, byteLength } = given('image.png', Buffer.from([0, 1, 2]))
    const err = await prepare({
      upserts: [{ pathname, hash: '../../other/blobs/x', byteLength }],
    }).catch(err => err)
    expect(err.message).to.equal('bad hash')
    expect(OError.getFullInfo(err)).to.include({ pathname: 'image.png' })
    expect(client.headBlob).not.to.have.been.called
    expect(client.putBlobFromStream).not.to.have.been.called
  })

  it('reads a binary file whose size the source does not give', async function () {
    const { pathname, hash } = given('image.png', Buffer.from([0, 1, 2]))
    const { upserts } = await prepare({ upserts: [{ pathname, hash }] })
    expect(upserts[0].blob.getHash()).to.equal(hash)
    expect(client.putBlobFromBuffer).to.have.been.calledOnceWith(
      HISTORY_ID,
      hash
    )
    expect(client.putBlobFromStream).not.to.have.been.called
  })

  it('does not read a binary file history already has', async function () {
    client.headBlob.resolves(true)
    const upsert = given('image.png', Buffer.from([0, 1, 2]))
    const { upserts } = await prepare({ upserts: [upsert] })
    expect(opened).to.deep.equal([])
    expect(upserts[0].blob.getHash()).to.equal(upsert.hash)
    expect(upserts[0].blob.getByteLength()).to.equal(3)
    expect(client.putBlobFromBuffer).not.to.have.been.called
    expect(client.putBlobFromStream).not.to.have.been.called
  })

  it('keeps a binary file binary whatever its new content', async function () {
    head.addFile(
      'data.txt',
      File.createLazyFromBlobs(await blobStore.putBinary('\u0000old'))
    )
    const { upserts } = await prepare({
      upserts: [given('data.txt', 'now text')],
    })
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
  })

  it('keeps a file a file where history holds it as text', async function () {
    head.addFile(
      'data.txt',
      File.createLazyFromBlobs(await blobStore.putString('old'), undefined, {
        importedAt: '2026-01-01T00:00:00.000Z',
      })
    )
    const { upserts } = await prepare({
      upserts: [given('data.txt', 'a,b\r\n')],
    })
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
  })

  it('keeps a doc a doc whatever its name', async function () {
    head.addFile('notes', File.fromString('old'))
    const { upserts } = await prepare({ upserts: [given('notes', 'new')] })
    expect(upserts[0].blob.getStringLength()).to.equal(3)
  })

  it('stores a file that is not UTF-8 as binary', async function () {
    const { upserts } = await prepare({
      upserts: [given('main.tex', Buffer.from([0xc3, 0x28]))],
    })
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
    expect(client.putBlobFromBuffer).to.have.been.calledOnceWith(
      HISTORY_ID,
      upserts[0].blob.getHash()
    )
  })

  it('stores a doc too long for the editor as binary', async function () {
    const { upserts } = await prepare({
      upserts: [given('main.tex', 'x'.repeat(1000))],
    })
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
  })

  it('still reads a file that could be a doc when history has its blob', async function () {
    client.headBlob.resolves(true)
    const { upserts } = await prepare({ upserts: [given('main.tex', 'text')] })
    expect(opened).to.deep.equal(['main.tex'])
    expect(upserts[0].blob.getStringLength()).to.equal(4)
  })

  it('stores a doc whose new bytes are not UTF-8 as binary', async function () {
    head.addFile('main.tex', File.fromString('old'))
    const { upserts } = await prepare({
      upserts: [given('main.tex', Buffer.from([0xc3, 0x28]))],
    })
    expect(upserts[0].blob.getStringLength()).to.equal(undefined)
  })

  it('classifies a moved file as any file arriving at its target', async function () {
    head.addFile('a.tex', File.fromString('text'))
    const { moves } = await prepare({
      moves: [{ from: 'a.tex', to: 'a.png', ...given('a.png', 'text') }],
    })
    expect(moves[0]).to.include({ from: 'a.tex', to: 'a.png' })
    expect(moves[0].blob.getStringLength()).to.equal(undefined)
  })

  it('classifies a move onto a taken pathname by what is there', async function () {
    head.addFile('a.tex', File.fromString('text'))
    head.addFile(
      'b.tex',
      File.createLazyFromBlobs(await blobStore.putBinary('\u0000bin'))
    )
    const { moves } = await prepare({
      moves: [{ from: 'a.tex', to: 'b.tex', ...given('b.tex', 'text') }],
    })
    expect(moves[0].blob.getStringLength()).to.equal(undefined)
  })

  it('collects the docs that could be the root doc', async function () {
    const { rootDocCandidates } = await prepare({
      upserts: [
        given('main.tex', '\\documentclass{article}\n'),
        given('notes.txt', 'notes'),
      ],
      collectRootDocCandidates: true,
    })
    expect(rootDocCandidates).to.deep.equal([
      { pathname: 'main.tex', length: 24, declaresDocumentClass: true },
    ])
  })

  it('collects none unless asked', async function () {
    const { rootDocCandidates } = await prepare({
      upserts: [given('main.tex', '\\documentclass{article}\n')],
    })
    expect(rootDocCandidates).to.deep.equal([])
  })

  it('reports a doc stored under another hash than the source gave', async function () {
    const upsert = given('main.tex', 'one\r\ntwo\r\n')
    const { upserts, sourceHashes } = await prepare({ upserts: [upsert] })
    expect(sourceHashes).to.deep.equal([
      {
        pathname: 'main.tex',
        sourceHash: upsert.hash,
        hash: upserts[0].blob.getHash(),
      },
    ])
    expect(upserts[0].blob.getHash()).to.not.equal(upsert.hash)
  })

  it('does not report source hashes when the stored hash matches the source hash', async function () {
    const { sourceHashes } = await prepare({
      upserts: [
        given('main.tex', 'one\ntwo\n'),
        given('image.png', Buffer.from([0, 1, 2])),
        given('data.tex', Buffer.from([0xc3, 0x28])),
      ],
    })
    expect(sourceHashes).to.deep.equal([])
  })

  it('adds sourceHash for a moved doc using its target pathname', async function () {
    head.addFile('a.tex', File.fromString('one\ntwo\n'))
    const move = { from: 'a.tex', to: 'b.tex', ...given('b.tex', 'one\r\n') }
    const { moves, sourceHashes } = await prepare({ moves: [move] })
    expect(sourceHashes).to.deep.equal([
      {
        pathname: 'b.tex',
        sourceHash: move.hash,
        hash: moves[0].blob.getHash(),
      },
    ])
  })

  it('adds sourceHashes in pathname order', async function () {
    const { sourceHashes } = await prepare({
      upserts: [given('b.tex', 'b\r\n'), given('a.tex', 'a\r\n')],
      moves: [{ from: 'x.tex', to: 'c.tex', ...given('c.tex', 'c\r\n') }],
    })
    expect(sourceHashes.map(({ pathname }) => pathname)).to.deep.equal([
      'a.tex',
      'b.tex',
      'c.tex',
    ])
  })
})
