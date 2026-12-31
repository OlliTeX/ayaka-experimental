import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Readable } from 'node:stream'
import sinon from 'sinon'
import type { SinonStub } from 'sinon'

import type * as EditorCore from '../../../index.ts'
import type { HistoryV1Client } from '../../../lib/client/client.ts'
import type * as SyncToHistory from '../../../lib/client/sync_to_history.ts'
import type * as Errors from '../../../lib/errors.ts'
import type * as BlobUtils from '../../../lib/blob_utils.ts'
import type { SyncDelta } from '../../../lib/sync_delta.ts'

const HISTORY_ID = '123'
const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'
const CONFIG = {
  textExtensions: ['tex'],
  editableFilenames: [],
  maxDocLength: 1000,
}

describe('syncToHistory', function () {
  // Loaded after the mocks, so Origin and Snapshot are the classes it checks.
  let core: typeof EditorCore
  let blobUtils: typeof BlobUtils
  let syncToHistory: typeof SyncToHistory.syncToHistory
  let errors: typeof Errors
  let blobs: Map<string, string>
  let client: Record<string, SinonStub>
  let source: Map<string, Buffer>

  beforeEach(async function () {
    vi.stubEnv('SYNC_DIFF_WORKERS', '0')
    vi.doMock('@overleaf/metrics', () => ({
      default: { inc: sinon.stub() },
    }))
    core = await import('../../../index.ts')
    blobUtils = await import('../../../lib/blob_utils.ts')
    ;({ syncToHistory } =
      await import('../../../lib/client/sync_to_history.ts'))
    errors = await import('../../../lib/errors.ts')

    blobs = new Map()
    source = new Map()
    client = {
      getHeadSnapshot: sinon.stub(),
      submitChanges: sinon.stub().resolves({ status: 'created' }),
      getAllChangesSince: sinon.stub().resolves([]),
      headBlob: sinon.stub().resolves(false),
      putBlobFromBuffer: sinon.stub().resolves(),
      putBlobFromStream: sinon
        .stub()
        .callsFake(
          async (historyId: string, hash: string, stream: Readable) => {
            await stream.toArray()
          }
        ),
      putBlobFromString: sinon
        .stub()
        .callsFake(async (historyId: string, hash: string, content: string) => {
          blobs.set(hash, content)
        }),
      getBlobString: sinon
        .stub()
        .callsFake(async (historyId: string, hash: string) => blobs.get(hash)),
    }
  })

  afterEach(function () {
    vi.unstubAllEnvs()
  })

  function givenHead(files: Record<string, string>, version = 3) {
    const snapshot = new core.Snapshot()
    for (const [pathname, content] of Object.entries(files)) {
      const hash = blobUtils.blobHashFromString(content)
      blobs.set(hash, content)
      snapshot.addFile(
        pathname,
        core.File.createLazyFromBlobs(
          new core.Blob(hash, Buffer.byteLength(content), content.length)
        )
      )
    }
    client.getHeadSnapshot.resolves({
      snapshot,
      version,
      changes: [],
      timestamp: null,
    })
  }

  function given(pathname: string, content: string | Buffer) {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content)
    source.set(pathname, buffer)
    return {
      pathname,
      hash: blobUtils.blobHashFromBuffer(buffer),
      byteLength: buffer.byteLength,
    }
  }

  function sync(
    delta: Partial<SyncDelta>,
    chooseRootDoc?: boolean,
    uploadTimeoutMs?: number
  ) {
    return syncToHistory({
      client: client as unknown as HistoryV1Client,
      historyId: HISTORY_ID,
      projectId: PROJECT_ID,
      origin: new core.Origin('github'),
      authors: [],
      delta: { upserts: [], removals: [], moves: [], ...delta },
      openFile: async pathname => Readable.from([source.get(pathname)!]),
      fileTypeConfig: CONFIG,
      maxFiles: 2000,
      attemptTimeoutMs: 60_000,
      uploadTimeoutMs,
      chooseRootDoc,
    })
  }

  function submitted() {
    expect(client.submitChanges).to.have.been.calledOnce
    const [historyId, rawChanges, endVersion, opts] =
      client.submitChanges.getCall(0).args
    expect(historyId).to.equal(HISTORY_ID)
    expect(opts).to.include({ projectId: PROJECT_ID })
    expect(rawChanges).to.have.length(1)
    return { change: rawChanges[0], endVersion }
  }

  it('refuses to write a pathname a project may not hold before touching history', async function () {
    const err = await sync({ upserts: [given('bad/../main.tex', 'x')] }).catch(
      err => err
    )
    expect(err).to.be.instanceOf(errors.SyncBadPathnameError)
    expect(err.info.pathname).to.equal('bad/../main.tex')
    expect(client.getHeadSnapshot).not.to.have.been.called
  })

  it('refuses to move a file to a pathname a project may not hold', async function () {
    const { hash, byteLength } = given('bad/../a.tex', 'x')
    await expect(
      sync({ moves: [{ from: 'a.tex', to: 'bad/../a.tex', hash, byteLength }] })
    ).to.be.rejectedWith(errors.SyncBadPathnameError)
  })

  it('refuses a sync past the file limit before reading any file', async function () {
    givenHead({ 'main.tex': 'text' })
    const err = await syncToHistory({
      client: client as unknown as HistoryV1Client,
      historyId: HISTORY_ID,
      projectId: PROJECT_ID,
      origin: new core.Origin('github'),
      authors: [],
      delta: { upserts: [given('more.tex', 'more')], removals: [], moves: [] },
      openFile: async () => {
        throw new Error('read a file')
      },
      fileTypeConfig: CONFIG,
      maxFiles: 1,
      attemptTimeoutMs: 60_000,
    }).catch(err => err)
    expect(err).to.be.instanceOf(errors.SyncTooManyFilesError)
  })

  it('refuses a file and a folder at one pathname before storing any file', async function () {
    givenHead({ 'a.tex': 'text' })
    await expect(
      sync({ upserts: [given('a.tex/b.tex', 'text')] })
    ).to.be.rejectedWith(errors.SyncPathConflictError)
    expect(client.putBlobFromString).not.to.have.been.called
  })

  it('skips a removal of a pathname history could not hold', async function () {
    givenHead({ 'main.tex': 'text' })
    expect(await sync({ removals: ['bad\u0000name.tex'] })).to.deep.equal({
      status: 'noop',
      version: 3,
      sourceHashes: [],
    })
    expect(client.submitChanges).not.to.have.been.called
  })

  it('stores a doc with \\n line endings', async function () {
    givenHead({ 'main.tex': 'old' })
    await sync({ upserts: [given('main.tex', 'one\r\ntwo\r\n')] })
    expect([...blobs.values()]).to.include('one\ntwo\n')
  })

  // The doc is changed during storage but has no "meaningful" changes to text.
  describe('with a doc stored with a different hash than the source gave', function () {
    it('adds a sourceHashes entry for the doc', async function () {
      givenHead({ 'main.tex': 'old' })
      const upsert = given('main.tex', 'one\r\ntwo\r\n')
      const result = await sync({ upserts: [upsert] })
      expect(result).to.deep.equal({
        status: 'applied',
        version: 4,
        sourceHashes: [
          {
            pathname: 'main.tex',
            sourceHash: upsert.hash,
            hash: blobUtils.blobHashFromString('one\ntwo\n'),
          },
        ],
      })
    })

    // History already has the doc, so nothing is committed, but the source's
    // copy still differs from history's and the caller has to know.
    it('has a sourceHash when the sync result is a noop', async function () {
      givenHead({ 'main.tex': 'one\ntwo\n' })
      const upsert = given('main.tex', 'one\r\ntwo\r\n')
      const result = await sync({ upserts: [upsert] })
      expect(result).to.deep.equal({
        status: 'noop',
        version: 3,
        sourceHashes: [
          {
            pathname: 'main.tex',
            sourceHash: upsert.hash,
            hash: blobUtils.blobHashFromString('one\ntwo\n'),
          },
        ],
      })
      expect(client.submitChanges).not.to.have.been.called
    })
  })

  it('rebuilds on what lands first without reading the files again', async function () {
    givenHead({ 'main.tex': 'old text' })
    client.submitChanges
      .onFirstCall()
      .resolves({ status: 'rejected', httpStatus: 422 })
    client.getAllChangesSince
      .onFirstCall()
      .resolves([
        new core.Change(
          [core.Operation.addFile('other.tex', core.File.fromString('theirs'))],
          new Date(),
          [],
          new core.Origin('editor'),
          ['65b9d7fb2a1b2c3d4e5f6a7b']
        ).toRaw(),
      ])
    const opened: string[] = []
    const result = await syncToHistory({
      client: client as unknown as HistoryV1Client,
      historyId: HISTORY_ID,
      projectId: PROJECT_ID,
      origin: new core.Origin('github'),
      authors: [],
      delta: {
        upserts: [given('main.tex', 'new text')],
        removals: [],
        moves: [],
      },
      openFile: async pathname => {
        opened.push(pathname)
        return Readable.from([source.get(pathname)!])
      },
      fileTypeConfig: CONFIG,
      maxFiles: 2000,
      attemptTimeoutMs: 60_000,
    })
    expect(result).to.deep.equal({
      status: 'applied',
      version: 5,
      sourceHashes: [],
    })
    expect(client.submitChanges.getCall(1).args[2]).to.equal(4)
    expect(opened).to.deep.equal(['main.tex'])
  })

  it('commits a pull as one change on top of the head', async function () {
    givenHead({ 'main.tex': 'old text', 'gone.tex': 'gone' })
    const result = await sync({
      upserts: [given('main.tex', 'new text\r\n')],
      removals: ['gone.tex'],
    })
    expect(result).to.include({ status: 'applied', version: 4 })

    const { change, endVersion } = submitted()
    expect(endVersion).to.equal(3)
    expect(change.origin).to.deep.equal({ kind: 'github' })
    expect(change.v2Authors).to.deep.equal([])
    expect(change.operations.map((op: any) => op.pathname)).to.deep.equal([
      'gone.tex',
      'main.tex',
    ])
    expect(change.operations[1]).to.have.property('textOperation')
  })

  it('commits an import with its root doc in the same change', async function () {
    givenHead({}, 0)
    await sync(
      {
        upserts: [
          given('main.tex', '\\documentclass{article}\n'),
          given('image.png', Buffer.from([0, 1, 2])),
        ],
      },
      true
    )
    const { change } = submitted()
    expect(
      change.operations.map((op: any) => [op.pathname, Object.keys(op)])
    ).to.deep.equal([
      ['main.tex', ['pathname', 'file']],
      ['image.png', ['pathname', 'file']],
      ['main.tex', ['pathname', 'metadata']],
    ])
    expect(change.operations[2].metadata).to.deep.equal({ main: true })
    expect(client.putBlobFromStream).to.have.been.calledOnce
    expect(client.putBlobFromBuffer).not.to.have.been.called
  })

  it('gives a streamed file the upload time the caller asks for', async function () {
    givenHead({}, 0)
    await sync(
      { upserts: [given('image.png', Buffer.from([0, 1, 2]))] },
      false,
      120_000
    )
    expect(client.putBlobFromStream.firstCall.args[4]).to.deep.equal({
      timeoutMs: 120_000,
    })
  })
})
