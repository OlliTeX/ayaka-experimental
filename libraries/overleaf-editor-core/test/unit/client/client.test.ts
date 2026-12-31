import { Readable } from 'node:stream'
import { vi, expect, describe, beforeEach, it, type TestContext } from 'vitest'
import sinon, { type SinonStub } from 'sinon'
import {
  rawChange,
  rawLoadedChange,
  rawLoadedChunk,
} from '../../../lib/schemas.ts'
import type {
  RawChange,
  RawLoadedChange,
  RawLoadedChunk,
} from '../../../lib/types.ts'

const HISTORY_V1_URL = 'http://history-v1:3100/api'
const HISTORY_ID = '42'
const HASH = 'a'.repeat(40)
const TIMESTAMP = '2026-08-28T09:00:00.000Z'

// Fixtures are parsed with history's own schemas, so each is a response
// history-v1 could actually serve.

/** A change as a chunk or a page of changes carries it: the added file loaded. */
function loadedChange(pathname: string): RawLoadedChange {
  return rawLoadedChange.parse({
    operations: [{ pathname, file: { hash: HASH, stringLength: 11 } }],
    timestamp: TIMESTAMP,
  })
}

/**
 * @param snapshotTimestamp when the version the chunk begins at was made
 */
function loadedChunk(
  startVersion: number,
  changes: RawLoadedChange[] = [],
  snapshotTimestamp?: string
): RawLoadedChunk {
  return rawLoadedChunk.parse({
    history: {
      snapshot: { files: {}, timestamp: snapshotTimestamp },
      changes,
    },
    startVersion,
  })
}

/** A change as a writer submits one. */
function submittedChange(pathname: string): RawChange {
  return rawChange.parse({
    operations: [{ pathname, newPathname: `renamed-${pathname}` }],
    timestamp: TIMESTAMP,
  })
}

/** A failed response, as fetch-utils' RequestFailedError carries one. */
function makeResponseError(status: number): Error {
  return Object.assign(new Error(`request failed with ${status}`), {
    response: { status },
  })
}

/** A request that never got a response, as node reports one. */
function makeTransportError(): Error {
  return Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
}

describe('HistoryV1Client', () => {
  beforeEach(async ctx => {
    ctx.FetchUtils = {
      fetchJson: sinon.stub().resolves({}),
      fetchNothing: sinon.stub().resolves(undefined),
      fetchStream: sinon.stub().resolves('stream'),
      fetchString: sinon.stub().resolves(''),
    }

    ctx.readStreams = []
    ctx.fs = {
      createReadStream: sinon.stub().callsFake((fsPath: string) => {
        const stream = { fsPath }
        ctx.readStreams.push(stream)
        return stream
      }),
    }
    ctx.fsPromises = {
      stat: sinon.stub().resolves({ size: 11 }),
    }

    vi.doMock('@overleaf/fetch-utils', () => ctx.FetchUtils)

    ctx.metrics = { inc: sinon.stub(), count: sinon.stub() }
    vi.doMock('@overleaf/metrics', () => ({ default: ctx.metrics }))

    vi.doMock('node:fs', () => ({ default: ctx.fs }))
    vi.doMock('node:fs/promises', () => ({ default: ctx.fsPromises }))

    // Make retry delays resolve immediately.
    ctx.sleep = sinon.stub().resolves()
    vi.doMock('node:timers/promises', () => ({
      default: { setTimeout: ctx.sleep },
    }))

    const { HistoryV1Client } = await import('../../../lib/client/client.ts')
    const errors = await import('../../../lib/client/errors.ts')
    ctx.errors = errors

    ctx.client = new HistoryV1Client({
      url: HISTORY_V1_URL,
      user: 'staging',
      pass: 'history-pass',
    })
  })

  function urlOf(stub: SinonStub, callIndex = 0): string {
    return stub.getCall(callIndex).args[0].toString()
  }

  function optsOf(stub: SinonStub, callIndex = 0) {
    return stub.getCall(callIndex).args[1]
  }

  describe('getChangesSince', () => {
    it('requests the changes after the given version', async ctx => {
      const change = loadedChange('main.tex')
      ctx.FetchUtils.fetchJson.resolves({ changes: [change], hasMore: true })
      const result = await ctx.client.getChangesSince(HISTORY_ID, 5)
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes?since=5`
      )
      expect(result).to.deep.equal({ changes: [change], hasMore: true })
    })

    it('authenticates with basic auth', async ctx => {
      // One read covers all reads: they share the credentials helper.
      ctx.FetchUtils.fetchJson.resolves({ changes: [], hasMore: false })
      await ctx.client.getChangesSince(HISTORY_ID, 5)
      expect(optsOf(ctx.FetchUtils.fetchJson).basicAuth).to.deep.equal({
        user: 'staging',
        password: 'history-pass',
      })
    })

    it('pages by the number of changes returned until hasMore is false', async ctx => {
      const [one, two, three] = ['one.tex', 'two.tex', 'three.tex'].map(
        loadedChange
      )
      ctx.FetchUtils.fetchJson
        .onCall(0)
        .resolves({ changes: [one, two], hasMore: true })
        .onCall(1)
        .resolves({ changes: [three], hasMore: true })
        .onCall(2)
        .resolves({ changes: [], hasMore: false })

      const collected: RawLoadedChange[] = []
      let since = 4
      let hasMore = true
      while (hasMore) {
        const page = await ctx.client.getChangesSince(HISTORY_ID, since)
        collected.push(...page.changes)
        since += page.changes.length
        hasMore = page.hasMore
      }

      expect(collected).to.deep.equal([one, two, three])
      expect(since).to.equal(7)
      expect([
        urlOf(ctx.FetchUtils.fetchJson, 0),
        urlOf(ctx.FetchUtils.fetchJson, 1),
        urlOf(ctx.FetchUtils.fetchJson, 2),
      ]).to.deep.equal([
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes?since=4`,
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes?since=6`,
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes?since=7`,
      ])
    })

    it('maps a 400 to a VersionOutOfBoundsError', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeResponseError(400))
      await expect(
        ctx.client.getChangesSince(HISTORY_ID, 5)
      ).to.be.rejectedWith(ctx.errors.VersionOutOfBoundsError)
      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(1)
    })
  })

  describe('getChangesInCurrentChunk', () => {
    it('requests the changes after the given version', async ctx => {
      const change = loadedChange('main.tex')
      ctx.FetchUtils.fetchJson.resolves({ changes: [change] })
      const result = await ctx.client.getChangesInCurrentChunk(HISTORY_ID, 5)
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes-current-chunk?since=5`
      )
      expect(result).to.deep.equal([change])
    })

    it('maps a 409 to a VersionOutsideCurrentChunkError', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeResponseError(409))
      await expect(
        ctx.client.getChangesInCurrentChunk(HISTORY_ID, 5)
      ).to.be.rejectedWith(ctx.errors.VersionOutsideCurrentChunkError)
      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(1)
    })

    it('maps a 400 to a VersionOutOfBoundsError', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeResponseError(400))
      await expect(
        ctx.client.getChangesInCurrentChunk(HISTORY_ID, 5)
      ).to.be.rejectedWith(ctx.errors.VersionOutOfBoundsError)
    })
  })

  describe('getLatestChunk', () => {
    it('returns the raw chunk', async ctx => {
      const chunk = loadedChunk(2, [loadedChange('main.tex')])
      ctx.FetchUtils.fetchJson.resolves(chunk)
      expect(await ctx.client.getLatestChunk(HISTORY_ID)).to.equal(chunk)
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/latest/history`
      )
    })
  })

  describe('getHeadSnapshot', () => {
    it('folds the chunk into the tree it ends at', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({
        chunk: loadedChunk(2, [loadedChange('main.tex')]),
      })

      const head = await ctx.client.getHeadSnapshot(HISTORY_ID)

      expect(head.snapshot.getFilePathnames()).to.deep.equal(['main.tex'])
      expect(head.version).to.equal(3)
      expect(head.timestamp).to.deep.equal(new Date(TIMESTAMP))
      // The changes the fold applied, for a caller that has to follow what
      // happened between an older version it holds and this one.
      expect(
        head.changes.map(change => change.getOperations().length)
      ).to.deep.equal([1])
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/latest/history`
      )
    })

    it('dates a chunk that carries no change by the version it begins at', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({
        chunk: loadedChunk(7, [], TIMESTAMP),
      })

      const head = await ctx.client.getHeadSnapshot(HISTORY_ID)

      expect(head.version).to.equal(7)
      expect(head.changes).to.deep.equal([])
      expect(head.timestamp).to.deep.equal(new Date(TIMESTAMP))
    })

    it('reports no timestamp where history has no date for the version', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({ chunk: loadedChunk(0) })

      const head = await ctx.client.getHeadSnapshot(HISTORY_ID)

      expect(head.version).to.equal(0)
      expect(head.timestamp).to.be.null
    })
  })

  describe('getSnapshotAtVersion', () => {
    it('stops at the version asked for', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({
        chunk: loadedChunk(2, [
          loadedChange('one.tex'),
          loadedChange('two.tex'),
        ]),
      })

      const at = await ctx.client.getSnapshotAtVersion(HISTORY_ID, 3)

      expect(at.snapshot.getFilePathnames()).to.deep.equal(['one.tex'])
      expect(at.version).to.equal(3)
      // Only what was applied, so `version - changes.length` is where they start.
      expect(at.changes).to.have.length(1)
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/versions/3/history`
      )
    })

    it('dates the version a chunk begins at', async ctx => {
      // A boundary version is served as the start of the newer chunk, so the
      // fold applies none of its changes.
      const earlier = '2026-08-27T09:00:00.000Z'
      ctx.FetchUtils.fetchJson.resolves({
        chunk: loadedChunk(4, [loadedChange('one.tex')], earlier),
      })

      const at = await ctx.client.getSnapshotAtVersion(HISTORY_ID, 4)

      expect(at.version).to.equal(4)
      expect(at.changes).to.deep.equal([])
      expect(at.timestamp).to.deep.equal(new Date(earlier))
    })

    it('refuses a chunk that does not reach the version', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({
        chunk: loadedChunk(2, [loadedChange('one.tex')]),
      })

      await expect(
        ctx.client.getSnapshotAtVersion(HISTORY_ID, 9)
      ).to.be.rejectedWith('history chunk does not cover the requested version')
    })
  })

  describe('getAllChangesSince', () => {
    it('follows the pages to the end of the range', async ctx => {
      const [one, two, three] = ['one.tex', 'two.tex', 'three.tex'].map(
        loadedChange
      )
      ctx.FetchUtils.fetchJson
        .onFirstCall()
        .resolves({ changes: [one, two], hasMore: true })
      ctx.FetchUtils.fetchJson
        .onSecondCall()
        .resolves({ changes: [three], hasMore: false })

      expect(await ctx.client.getAllChangesSince(HISTORY_ID, 5)).to.deep.equal([
        one,
        two,
        three,
      ])
      expect(urlOf(ctx.FetchUtils.fetchJson, 0)).to.contain('since=5')
      expect(urlOf(ctx.FetchUtils.fetchJson, 1)).to.contain('since=7')
    })

    it('stops on an empty page rather than spinning', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({ changes: [], hasMore: true })

      expect(await ctx.client.getAllChangesSince(HISTORY_ID, 5)).to.deep.equal(
        []
      )
      expect(ctx.FetchUtils.fetchJson).to.have.been.calledOnce
    })

    it('refuses a range longer than it will read', async ctx => {
      ctx.FetchUtils.fetchJson.resolves({
        changes: [loadedChange('main.tex')],
        hasMore: true,
      })

      await expect(
        ctx.client.getAllChangesSince(HISTORY_ID, 5, { maxPages: 3 })
      ).to.be.rejectedWith(ctx.errors.ChangeWindowTooLongError)
      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(3)
    })
  })

  describe('getLatestVersion', () => {
    it('returns where the history is, without reading it', async ctx => {
      const latest = { version: 7, timestamp: null, v2Authors: null }
      ctx.FetchUtils.fetchJson.resolves(latest)

      expect(await ctx.client.getLatestVersion(HISTORY_ID)).to.equal(latest)

      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/latest/version`
      )
    })
  })

  describe('getHeadVersion', () => {
    it('returns the version alone', async ctx => {
      const head = { version: 7 }
      ctx.FetchUtils.fetchJson.resolves(head)

      expect(await ctx.client.getHeadVersion(HISTORY_ID)).to.equal(head)

      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/latest/head-version`
      )
    })

    it('stops on the signal the caller gives', async ctx => {
      const controller = new AbortController()
      ctx.FetchUtils.fetchJson.callsFake(async () => {
        controller.abort()
        throw makeTransportError()
      })

      await expect(
        ctx.client.getHeadVersion(HISTORY_ID, { signal: controller.signal })
      ).to.be.rejected

      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(1)
      const [, { signal }] = ctx.FetchUtils.fetchJson.firstCall.args
      expect(signal.aborted).to.equal(true)
    })

    it('stops waiting to retry once the caller gives up', async ctx => {
      const controller = new AbortController()
      ctx.FetchUtils.fetchJson.rejects(makeTransportError())
      const abortError = Object.assign(new Error('aborted'), {
        name: 'AbortError',
      })
      ctx.sleep.callsFake(async () => {
        controller.abort()
        throw abortError
      })

      await expect(
        ctx.client.getHeadVersion(HISTORY_ID, { signal: controller.signal })
      ).to.be.rejectedWith(abortError)

      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(1)
      const [, , { signal }] = ctx.sleep.firstCall.args
      expect(signal).to.equal(controller.signal)
    })
  })

  describe('getProjectSnapshotAtVersion', () => {
    it('returns the project as it stood at the version', async ctx => {
      const snapshot = {
        files: {
          // The two shapes a file arrives in: the content of a doc history
          // holds as text, and the blob hash of anything else.
          'main.tex': { data: { content: 'hello world\n' } },
          'figure.png': { data: { hash: HASH } },
        },
      }
      ctx.FetchUtils.fetchJson.resolves(snapshot)

      expect(
        await ctx.client.getProjectSnapshotAtVersion(HISTORY_ID, 7)
      ).to.equal(snapshot)

      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/versions/7/project_snapshot`
      )
    })
  })

  describe('what it logs about a failure', () => {
    function warnings(ctx: TestContext) {
      return ctx.logger.warn.getCalls().map(call => ({
        ...call.args[0],
        msg: call.args[1],
      }))
    }

    it('says what it decided, and which request it decided about', async ctx => {
      ctx.FetchUtils.fetchJson
        .onFirstCall()
        .rejects(makeResponseError(503))
        .onSecondCall()
        .resolves({})

      await ctx.client.getLatestChunk(HISTORY_ID)

      const [line, ...rest] = warnings(ctx)
      expect(rest).to.have.length(0)
      expect(line.msg).to.equal('outgoing request failed, retrying')
      expect(line.service).to.equal('history-v1')
      expect(line.operation).to.equal('getLatestChunk')
      expect(line.attempt).to.equal(1)
      expect(line.maxRetries).to.equal(3)
      expect(line.retryInMs).to.equal(100)
    })

    it('logs the attempts it swallows and not the one it throws', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeTransportError())

      await expect(ctx.client.getLatestChunk(HISTORY_ID)).to.be.rejected

      expect(ctx.FetchUtils.fetchJson.callCount).to.equal(3)
      const lines = warnings(ctx)
      expect(lines.map(line => line.msg)).to.deep.equal([
        'outgoing request failed, retrying',
        'outgoing request failed, retrying',
      ])
      expect(lines.map(line => line.attempt)).to.deep.equal([1, 2])
      expect(lines.map(line => line.retryInMs)).to.deep.equal([100, 200])
    })

    it('leaves an error it will not retry to the caller', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeResponseError(400))

      await expect(ctx.client.getLatestChunk(HISTORY_ID)).to.be.rejected

      expect(warnings(ctx)).to.have.length(0)
    })
  })

  describe('what it counts', () => {
    function counts(ctx: TestContext, name: string) {
      return ctx.metrics.inc
        .getCalls()
        .filter(call => call.args[0] === name)
        .map(call => call.args[2])
    }

    it('counts every attempt by how it ended', async ctx => {
      ctx.FetchUtils.fetchJson
        .onFirstCall()
        .rejects(makeResponseError(503))
        .onSecondCall()
        .resolves({})

      await ctx.client.getLatestChunk(HISTORY_ID)

      expect(counts(ctx, 'outgoing_requests_total')).to.deep.equal([
        { service: 'history-v1', operation: 'getLatestChunk', status: '503' },
        { service: 'history-v1', operation: 'getLatestChunk', status: 'ok' },
      ])
    })

    it('counts a retry where the decision to retry is made', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeTransportError())

      await expect(ctx.client.getLatestChunk(HISTORY_ID)).to.be.rejected

      expect(counts(ctx, 'outgoing_request_retries_total')).to.deep.equal([
        {
          service: 'history-v1',
          operation: 'getLatestChunk',
          status: 'transport_error',
        },
        {
          service: 'history-v1',
          operation: 'getLatestChunk',
          status: 'transport_error',
        },
      ])
    })

    it('counts no retry for a failure it hands straight back', async ctx => {
      ctx.FetchUtils.fetchJson.rejects(makeResponseError(400))

      await expect(ctx.client.getLatestChunk(HISTORY_ID)).to.be.rejected

      expect(counts(ctx, 'outgoing_request_retries_total')).to.have.length(0)
    })
  })

  describe('getChunkAtVersion', () => {
    it('requests the chunk holding the version', async ctx => {
      const chunk = loadedChunk(10, [loadedChange('main.tex')])
      ctx.FetchUtils.fetchJson.resolves(chunk)

      expect(await ctx.client.getChunkAtVersion(HISTORY_ID, 12)).to.equal(chunk)
      expect(urlOf(ctx.FetchUtils.fetchJson)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/versions/12/history`
      )
    })
  })

  describe('headBlob', () => {
    it('returns true when the blob exists', async ctx => {
      expect(await ctx.client.headBlob(HISTORY_ID, HASH)).to.be.true
      expect(urlOf(ctx.FetchUtils.fetchNothing)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/blobs/${HASH}`
      )
      expect(optsOf(ctx.FetchUtils.fetchNothing).method).to.equal('HEAD')
    })

    it('returns false on a 404', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(404))
      expect(await ctx.client.headBlob(HISTORY_ID, HASH)).to.be.false
    })

    it('throws on a server error', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(500))
      await expect(ctx.client.headBlob(HISTORY_ID, HASH)).to.be.rejected
    })
  })

  describe('getBlobStream', () => {
    it('returns the response stream', async ctx => {
      expect(await ctx.client.getBlobStream(HISTORY_ID, HASH)).to.equal(
        'stream'
      )
      expect(urlOf(ctx.FetchUtils.fetchStream)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/blobs/${HASH}`
      )
    })

    it('maps a 404 to a BlobNotFoundError', async ctx => {
      ctx.FetchUtils.fetchStream.rejects(makeResponseError(404))
      await expect(
        ctx.client.getBlobStream(HISTORY_ID, HASH)
      ).to.be.rejectedWith(ctx.errors.BlobNotFoundError)
    })
  })

  describe('getBlobString', () => {
    it('returns the blob content', async ctx => {
      ctx.FetchUtils.fetchString.resolves('hello world\n')
      expect(await ctx.client.getBlobString(HISTORY_ID, HASH)).to.equal(
        'hello world\n'
      )
      expect(urlOf(ctx.FetchUtils.fetchString)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/blobs/${HASH}`
      )
    })

    it('maps a 404 to a BlobNotFoundError without retrying', async ctx => {
      ctx.FetchUtils.fetchString.rejects(makeResponseError(404))
      await expect(
        ctx.client.getBlobString(HISTORY_ID, HASH)
      ).to.be.rejectedWith(ctx.errors.BlobNotFoundError)
      expect(ctx.FetchUtils.fetchString.callCount).to.equal(1)
    })
  })

  describe('putBlobFromFile', () => {
    const FS_PATH = '/tmp/hash_folder/some-uuid'

    it('uploads the file with an explicit content length', async ctx => {
      await ctx.client.putBlobFromFile(HISTORY_ID, HASH, FS_PATH)
      expect(urlOf(ctx.FetchUtils.fetchNothing)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/blobs/${HASH}`
      )
      const opts = optsOf(ctx.FetchUtils.fetchNothing)
      expect(opts.method).to.equal('PUT')
      expect(opts.headers).to.deep.equal({ 'Content-Length': '11' })
      expect(opts.body).to.equal(ctx.readStreams[0])
    })

    it('creates a fresh read stream for every attempt', async ctx => {
      ctx.FetchUtils.fetchNothing
        .onFirstCall()
        .rejects(makeResponseError(503))
        .onSecondCall()
        .resolves()
      await ctx.client.putBlobFromFile(HISTORY_ID, HASH, FS_PATH)
      expect(ctx.fs.createReadStream.callCount).to.equal(2)
      expect(ctx.readStreams).to.have.length(2)
      expect(optsOf(ctx.FetchUtils.fetchNothing, 0).body).to.equal(
        ctx.readStreams[0]
      )
      expect(optsOf(ctx.FetchUtils.fetchNothing, 1).body).to.equal(
        ctx.readStreams[1]
      )
    })

    it('maps a 409 to a BlobHashMismatchError', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(409))
      await expect(
        ctx.client.putBlobFromFile(HISTORY_ID, HASH, FS_PATH)
      ).to.be.rejectedWith(ctx.errors.BlobHashMismatchError)
    })

    it('maps a 413 to a BlobTooLargeError', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(413))
      await expect(
        ctx.client.putBlobFromFile(HISTORY_ID, HASH, FS_PATH)
      ).to.be.rejectedWith(ctx.errors.BlobTooLargeError)
    })
  })

  describe('putBlobFromString', () => {
    it('uploads the string with its byte length', async ctx => {
      await ctx.client.putBlobFromString(HISTORY_ID, HASH, 'héllo')
      const opts = optsOf(ctx.FetchUtils.fetchNothing)
      expect(opts.method).to.equal('PUT')
      expect(opts.body).to.equal('héllo')
      expect(opts.headers).to.deep.equal({ 'Content-Length': '6' })
    })
  })

  describe('putBlobFromStream', () => {
    it('gives the upload 60 seconds by default', async ctx => {
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      await ctx.client.putBlobFromStream(
        HISTORY_ID,
        HASH,
        Readable.from(['x']),
        1
      )
      expect(timeout).toHaveBeenCalledWith(60_000)
    })

    it('gives the upload the time the caller asks for', async ctx => {
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      await ctx.client.putBlobFromStream(
        HISTORY_ID,
        HASH,
        Readable.from(['x']),
        1,
        { timeoutMs: 120_000 }
      )
      expect(timeout).toHaveBeenCalledWith(120_000)
    })
  })

  describe('submitChanges', () => {
    const CHANGES = [submittedChange('main.tex')]
    const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'
    const OPTS = { projectId: PROJECT_ID }

    it('posts a bare array of changes at the end version', async ctx => {
      const result = await ctx.client.submitChanges(
        HISTORY_ID,
        CHANGES,
        9,
        OPTS
      )
      expect(urlOf(ctx.FetchUtils.fetchNothing)).to.equal(
        `${HISTORY_V1_URL}/projects/${HISTORY_ID}/changes?end_version=9&projectId=${PROJECT_ID}`
      )
      const opts = optsOf(ctx.FetchUtils.fetchNothing)
      expect(opts.method).to.equal('POST')
      expect(opts.json).to.equal(CHANGES)
      expect(result).to.deep.equal({ status: 'created' })
    })

    it('names the project history announces the changes on', async ctx => {
      // The history id does not name that channel, and a commit that leaves the
      // project id out is written without any open editor being told -- which at
      // the stages where the editor reads the project from history means it goes
      // on showing content nothing will correct.
      await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      const url = new URL(urlOf(ctx.FetchUtils.fetchNothing))
      expect(url.searchParams.get('projectId')).to.equal(PROJECT_ID)
    })

    it('refuses to send without a project id', async ctx => {
      await expect(
        ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, {
          projectId: undefined as unknown as string,
        })
      ).to.be.rejectedWith('submitChanges requires a projectId')
      expect(ctx.FetchUtils.fetchNothing).not.to.have.been.called
    })

    it("reports a 422 as rejected, with history's answer", async ctx => {
      const answer = makeResponseError(422)
      ctx.FetchUtils.fetchNothing.rejects(answer)
      expect(
        await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      ).to.deep.equal({ status: 'rejected', httpStatus: 422, err: answer })
    })

    it('reports a 413 as rejected rather than throwing', async ctx => {
      // A batch too large for history-v1's body limit is rejected content, and
      // a caller that lets it throw rebuilds the same batch for ever.
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(413))
      expect(
        await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      ).to.include({ status: 'rejected', httpStatus: 413 })
    })

    it('reports any other client error as rejected', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(404))
      expect(
        await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      ).to.include({ status: 'rejected', httpStatus: 404 })
    })

    it('throws on a credentials error', async ctx => {
      // Reporting this as a rejection would let a misconfigured deployment call
      // every commit a rejection and write nothing at all.
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(401))
      await expect(ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)).to.be
        .rejected
    })

    it('throws on a forbidden error', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(403))
      await expect(ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)).to.be
        .rejected
    })

    it('reports a server error as ambiguous', async ctx => {
      const err = makeResponseError(502)
      ctx.FetchUtils.fetchNothing.rejects(err)
      const result = await ctx.client.submitChanges(
        HISTORY_ID,
        CHANGES,
        9,
        OPTS
      )
      expect(result.status).to.equal('ambiguous')
      expect(result).to.have.property('err', err)
    })

    it('reports a transport error as ambiguous', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeTransportError())
      const result = await ctx.client.submitChanges(
        HISTORY_ID,
        CHANGES,
        9,
        OPTS
      )
      expect(result.status).to.equal('ambiguous')
    })

    it('never retries, because the commit may have landed', async ctx => {
      ctx.FetchUtils.fetchNothing.rejects(makeResponseError(503))
      await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      expect(ctx.FetchUtils.fetchNothing.callCount).to.equal(1)
    })

    it("gives a commit an editor's 10 seconds by default", async ctx => {
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, OPTS)
      expect(timeout).toHaveBeenCalledWith(10_000)
    })

    it('gives a commit the time the caller asks for', async ctx => {
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      await ctx.client.submitChanges(HISTORY_ID, CHANGES, 9, {
        ...OPTS,
        timeoutMs: 60_000,
      })
      expect(timeout).toHaveBeenCalledWith(60_000)
    })
  })
})
