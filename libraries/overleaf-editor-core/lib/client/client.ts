/**
 * Client for history-v1, addressed by history id (not mongo project id) and
 * authenticated with basic auth. Reads include changes still buffered in
 * redis. Avoid `/latest/history/raw`: its end version lags behind the buffer.
 */

import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import type { Readable } from 'node:stream'
import OError from '@overleaf/o-error'
import {
  fetchJson,
  fetchNothing,
  fetchStream,
  fetchString,
} from '@overleaf/fetch-utils'
import { Chunk } from '../../index.ts'
import type { Change, Snapshot } from '../../index.ts'
import type { RawLoadedChange, RawLoadedChunk } from '../types.ts'
import {
  BlobHashMismatchError,
  BlobNotFoundError,
  BlobTooLargeError,
  ChangeWindowTooLongError,
  VersionOutOfBoundsError,
  VersionOutsideCurrentChunkError,
} from './errors.ts'
import {
  getStatus,
  instrumentedRequest,
  withRetry,
} from './outgoing_requests.ts'

/** Matches the timeout web uses for its other internal services. */
const READ_TIMEOUT_MS = 30_000

/** Matches web's requestBlob: a blob can be a whole file of any size. */
const BLOB_DOWNLOAD_TIMEOUT_MS = 10 * 60_000

/** As web's uploadBlobFromDisk gives the same route today. */
const BLOB_UPLOAD_TIMEOUT_MS = 60_000

/**
 * What a commit may take.
 *
 * Shorter than a read, because a commit lands at the head and the head is in
 * redis: commit_changes.js appends to the buffer and leaves persistence to the
 * background, so the work is a redis write and the blob metadata the hollow
 * snapshot needs. real-time gives the editor's whole apply-change operation --
 * every attempt of it -- the same 10s, and a change slower than that has lost
 * the editor it came from anyway.
 *
 * Not shorter still, because a caller that runs out of budget is left not
 * knowing whether the commit landed, and the read-back that settles that costs
 * more than the wait it saved.
 */
const SUBMIT_CHANGES_TIMEOUT_MS = 10_000

export type HistoryV1Config = {
  /**
   * base URL, including the /api prefix
   */
  url: string
  /** basic auth user */
  user: string
  /** basic auth password */
  pass: string
}

/**
 * The outcome of a commit.
 *
 * `rejected` covers every 4xx history-v1 answers a commit with, not only the
 * 422 that means "your end_version is stale or your operations do not apply":
 * a caller that lets any other 4xx throw stops making progress for good, since
 * the same batch is rebuilt and rejected on every attempt afterwards. The
 * status is carried so a caller can tell the cases apart when it reports them.
 *
 * `ambiguous` means the request never came back with an answer, so whether the
 * commit landed is unknown and only reading the changes back can settle it.
 */
export type SubmitChangesResult =
  | { status: 'created' }
  | { status: 'rejected'; httpStatus: number; err: Error }
  | { status: 'ambiguous'; err: Error }

/**
 * A chunk as returned by the history routes, with its files loaded rather than
 * stored as bare hashes.
 */
export type RawChunkResponse = {
  chunk: RawLoadedChunk
}

/**
 * A project's file tree at one version: a chunk's snapshot with the chunk's
 * changes applied up to that version.
 */
export type HistorySnapshot = {
  snapshot: Snapshot
  /** the version the snapshot stands at */
  version: number
  /**
   * the changes applied to reach `version`, in order, starting at version
   * `version - changes.length`
   */
  changes: Change[]
  /** when `version` was made; null only for version 0 */
  timestamp: Date | null
}

/**
 * A file in a project snapshot: the content itself where history holds the file
 * as an editable doc, and the hash of its blob otherwise, for a caller that
 * wants the bytes to read from the blob store. A pathname history has no file
 * under is null.
 *
 * Content rather than a hash is not only a convenience: a doc with tracked
 * deletes is served with them filtered out, and its blob still holds them, so
 * the hash would name different bytes than the ones described here.
 */
export type ProjectSnapshotFile =
  | { data: { content: string } }
  | { data: { hash: string } }
  | null

/** The project as it stood at a version, file by file. */
export type ProjectSnapshotResponse = {
  files: Record<string, ProjectSnapshotFile>
}

/** Inferred: the global `Response` type may differ from fetch-utils'. */
type FetchStream = Awaited<ReturnType<typeof fetchStream>>

/** What may be sent as a request body, taken from the helper that sends it. */
type RequestBody = NonNullable<Parameters<typeof fetchNothing>[1]>['body']

export class HistoryV1Client {
  private readonly baseUrl: string
  private readonly basicAuth: { user: string; password: string }

  constructor({ url, user, pass }: HistoryV1Config) {
    this.baseUrl = url
    this.basicAuth = { user, password: pass }
  }

  /**
   * @param path - route below /projects/:historyId
   */
  private _url(historyId: string, path: string): URL {
    return new URL(`${this.baseUrl}/projects/${historyId}/${path}`)
  }

  /**
   * @param operation - metrics label
   */
  private async _request<T>(
    operation: string,
    fn: () => Promise<T>,
    signal?: AbortSignal
  ): Promise<T> {
    return await withRetry(
      operation,
      () => instrumentedRequest(operation, fn),
      signal
    )
  }

  /**
   * @param operation - metrics label
   * @param signal - aborts the request and any pending retry
   */
  private async _fetchJson(
    url: URL,
    operation: string,
    signal?: AbortSignal
  ): Promise<any> {
    return await this._request(
      operation,
      () =>
        fetchJson(url, {
          basicAuth: this.basicAuth,
          signal: signal
            ? AbortSignal.any([AbortSignal.timeout(READ_TIMEOUT_MS), signal])
            : AbortSignal.timeout(READ_TIMEOUT_MS),
        }),
      signal
    )
  }

  /**
   * Read the changes after version `since`, up to the end of its chunk.
   * Page with `since += changes.length` while `hasMore` is true.
   */
  async getChangesSince(
    historyId: string,
    since: number
  ): Promise<{ changes: RawLoadedChange[]; hasMore: boolean }> {
    const url = this._url(historyId, 'changes')
    url.searchParams.set('since', String(since))
    let body
    try {
      body = await this._fetchJson(url, 'getChangesSince')
    } catch (err) {
      if (getStatus(err) === 400) {
        throw new VersionOutOfBoundsError('history version out of bounds', {
          historyId,
          since,
        }).withCause(err)
      }
      throw OError.tag(err, 'failed to get history changes', {
        historyId,
        since,
      })
    }
    return { changes: body.changes, hasMore: body.hasMore }
  }

  /**
   * The changes after `since` from the current chunk only; unpaged, unlike
   * `getChangesSince`.
   *
   * @throws {VersionOutsideCurrentChunkError} where `since` predates the current
   *   chunk
   */
  async getChangesInCurrentChunk(
    historyId: string,
    since: number
  ): Promise<RawLoadedChange[]> {
    const url = this._url(historyId, 'changes-current-chunk')
    url.searchParams.set('since', String(since))
    let body
    try {
      body = await this._fetchJson(url, 'getChangesInCurrentChunk')
    } catch (err) {
      const status = getStatus(err)
      if (status === 409) {
        throw new VersionOutsideCurrentChunkError(
          'history version predates the current chunk',
          { historyId, since }
        ).withCause(err)
      }
      if (status === 400) {
        throw new VersionOutOfBoundsError('history version out of bounds', {
          historyId,
          since,
        }).withCause(err)
      }
      throw OError.tag(err, 'failed to get changes in the current chunk', {
        historyId,
        since,
      })
    }
    return body.changes
  }

  /**
   * Every change after version `since`, read across all pages.
   *
   * @param opts.until - stop once this version is reached
   * @throws {ChangeWindowTooLongError} where the range does not fit in maxPages
   */
  async getAllChangesSince(
    historyId: string,
    since: number,
    { maxPages = 100, until }: { maxPages?: number; until?: number } = {}
  ): Promise<RawLoadedChange[]> {
    const all: RawLoadedChange[] = []
    let from = since
    for (let page = 0; page < maxPages; page++) {
      if (until != null && from >= until) return all
      const { changes, hasMore } = await this.getChangesSince(historyId, from)
      all.push(...changes)
      from += changes.length
      // Guard against an empty page with hasMore, which would loop forever.
      if (!hasMore || changes.length === 0) return all
    }
    throw new ChangeWindowTooLongError('too many changes to read back', {
      historyId,
      since,
      pages: maxPages,
      changes: all.length,
    })
  }

  /**
   * Read where the project's history is, without reading the history itself.
   *
   * For a caller that only needs the version, and the author and time of the
   * change that produced it: a chunk carries every change in it, and this
   * answers from the same chunk without sending it.
   */
  async getLatestVersion(historyId: string): Promise<{
    version: number
    timestamp: string | null
    v2Authors: Array<string | null> | null
  }> {
    const url = this._url(historyId, 'latest/version')
    try {
      return await this._fetchJson(url, 'getLatestVersion')
    } catch (err) {
      throw OError.tag(err, 'failed to get latest history version', {
        historyId,
      })
    }
  }

  /**
   * Latest version of the project, including changes buffered in redis.
   * Unlike getLatestVersion, this does not load the latest chunk.
   */
  async getHeadVersion(
    historyId: string,
    { signal }: { signal?: AbortSignal } = {}
  ): Promise<{ version: number }> {
    const url = this._url(historyId, 'latest/head-version')
    try {
      return await this._fetchJson(url, 'getHeadVersion', signal)
    } catch (err) {
      throw OError.tag(err, 'failed to get head history version', {
        historyId,
      })
    }
  }

  /** The project as it stood at a version, {@see ProjectSnapshotResponse}. */
  async getProjectSnapshotAtVersion(
    historyId: string,
    version: number
  ): Promise<ProjectSnapshotResponse> {
    const url = this._url(historyId, `versions/${version}/project_snapshot`)
    try {
      return await this._fetchJson(url, 'getProjectSnapshot')
    } catch (err) {
      throw OError.tag(err, 'failed to get history project snapshot', {
        historyId,
        version,
      })
    }
  }

  /**
   * Read the latest chunk, including the changes still buffered in redis.
   */
  async getLatestChunk(historyId: string): Promise<RawChunkResponse> {
    const url = this._url(historyId, 'latest/history')
    try {
      return await this._fetchJson(url, 'getLatestChunk')
    } catch (err) {
      throw OError.tag(err, 'failed to get latest history chunk', { historyId })
    }
  }

  /**
   * Read the chunk that contains the given version, including the changes still
   * buffered in redis.
   */
  async getChunkAtVersion(
    historyId: string,
    version: number
  ): Promise<RawChunkResponse> {
    const url = this._url(historyId, `versions/${version}/history`)
    try {
      return await this._fetchJson(url, 'getChunkAtVersion')
    } catch (err) {
      if (getStatus(err) === 404) {
        throw new VersionOutOfBoundsError('history version out of bounds', {
          historyId,
          version,
        }).withCause(err)
      }
      throw OError.tag(err, 'failed to get history chunk at version', {
        historyId,
        version,
      })
    }
  }

  /**
   * The project's file tree and version at the head.
   */
  async getHeadSnapshot(historyId: string): Promise<HistorySnapshot> {
    const raw = await this.getLatestChunk(historyId)
    return _foldChunk(historyId, raw, null)
  }

  /**
   * The project's file tree as it stood at `version`.
   */
  async getSnapshotAtVersion(
    historyId: string,
    version: number
  ): Promise<HistorySnapshot> {
    const raw = await this.getChunkAtVersion(historyId, version)
    return _foldChunk(historyId, raw, version)
  }

  /**
   * Whether the project already has that blob.
   *
   * Not something an upload needs: a blob is addressed by its hash, so storing
   * one twice is storing it once, and every writer here PUTs without asking.
   * This is for the caller that would have to fetch the content from somewhere
   * else -- GitHub, Dropbox, filestore -- before it could upload it, and asks
   * first so it can skip that fetch, which is the expensive half.
   */
  async headBlob(historyId: string, hash: string): Promise<boolean> {
    const url = this._url(historyId, `blobs/${hash}`)
    try {
      await this._request('headBlob', () =>
        fetchNothing(url, {
          method: 'HEAD',
          basicAuth: this.basicAuth,
          signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        })
      )
      return true
    } catch (err) {
      if (getStatus(err) === 404) {
        return false
      }
      throw OError.tag(err, 'failed to check history blob', { historyId, hash })
    }
  }

  async getBlobStream(historyId: string, hash: string): Promise<FetchStream> {
    const url = this._url(historyId, `blobs/${hash}`)
    try {
      return await this._request('getBlob', () =>
        fetchStream(url, {
          basicAuth: this.basicAuth,
          signal: AbortSignal.timeout(BLOB_DOWNLOAD_TIMEOUT_MS),
        })
      )
    } catch (err) {
      if (getStatus(err) === 404) {
        throw new BlobNotFoundError('history blob not found', {
          historyId,
          hash,
        }).withCause(err)
      }
      throw OError.tag(err, 'failed to download history blob', {
        historyId,
        hash,
      })
    }
  }

  /**
   * Read a blob into memory as bytes. Use getBlobString for known text.
   */
  async getBlobBuffer(historyId: string, hash: string): Promise<Buffer> {
    return await buffer(await this.getBlobStream(historyId, hash))
  }

  /**
   * Read a blob as a string. Only for content that is known to be text, i.e. a
   * blob referenced by an editable file.
   */
  async getBlobString(historyId: string, hash: string): Promise<string> {
    const url = this._url(historyId, `blobs/${hash}`)
    try {
      return await this._request('getBlob', () =>
        fetchString(url, {
          basicAuth: this.basicAuth,
          // Text is capped at the doc size limit, so a read timeout suffices.
          signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        })
      )
    } catch (err) {
      if (getStatus(err) === 404) {
        throw new BlobNotFoundError('history blob not found', {
          historyId,
          hash,
        }).withCause(err)
      }
      throw OError.tag(err, 'failed to download history blob', {
        historyId,
        hash,
      })
    }
  }

  /**
   * Send a blob's bytes. Idempotent, as a blob is addressed by its hash.
   *
   * @param body - produced per attempt, since a consumed stream cannot be
   *   resent
   * @param opts.retry - false where the body cannot be produced a second time,
   *   in which case an attempt is all there is
   */
  private async _putBlob(
    historyId: string,
    hash: string,
    byteLength: number,
    body: () => RequestBody,
    {
      retry = true,
      timeoutMs = BLOB_UPLOAD_TIMEOUT_MS,
    }: { retry?: boolean; timeoutMs?: number } = {}
  ): Promise<void> {
    const url = this._url(historyId, `blobs/${hash}`)
    const send = () =>
      fetchNothing(url, {
        method: 'PUT',
        body: body(),
        headers: { 'Content-Length': String(byteLength) },
        basicAuth: this.basicAuth,
        signal: AbortSignal.timeout(timeoutMs),
      })
    try {
      await (retry
        ? this._request('putBlob', send)
        : instrumentedRequest('putBlob', send))
    } catch (err) {
      const info = { historyId, hash, byteLength }
      const status = getStatus(err)
      if (status === 409) {
        // The server recomputes the hash, so a mismatch is a bug on our side.
        throw new BlobHashMismatchError(
          'history rejected the blob hash',
          info
        ).withCause(err)
      }
      if (status === 413) {
        throw new BlobTooLargeError(
          'blob too large for history',
          info
        ).withCause(err)
      }
      // Everything the request path throws is an Error.
      throw OError.tag(err as Error, 'failed to upload history blob', info)
    }
  }

  /**
   * Upload a blob from disk.
   *
   * @param hash - hash of the file contents, recomputed by the server
   */
  async putBlobFromFile(
    historyId: string,
    hash: string,
    fsPath: string
  ): Promise<void> {
    const { size: byteLength } = await fsPromises.stat(fsPath)
    await this._putBlob(historyId, hash, byteLength, () =>
      fs.createReadStream(fsPath)
    )
  }

  /**
   * Upload a blob from a string.
   *
   * @param hash - hash of the content, recomputed by the server
   */
  async putBlobFromString(
    historyId: string,
    hash: string,
    content: string
  ): Promise<void> {
    await this._putBlob(
      historyId,
      hash,
      Buffer.byteLength(content),
      () => content
    )
  }

  /**
   * Upload a blob from a buffer.
   *
   * @param hash - hash of the content, recomputed by the server
   */
  async putBlobFromBuffer(
    historyId: string,
    hash: string,
    buffer: Buffer
  ): Promise<void> {
    await this._putBlob(historyId, hash, buffer.byteLength, () => buffer)
  }

  /**
   * Upload a blob by piping it from somewhere else, without holding it in
   * memory or on disk.
   *
   * Deliberately **not** retried, unlike the other three: the stream comes from
   * a caller and cannot be replayed, so a second attempt would send a consumed
   * stream and store an empty blob under a hash that describes real content.
   * A caller that wants retries has to be able to open the stream again.
   *
   * @param hash - hash of the content, recomputed by the server
   * @param opts.timeoutMs for a source slower than history, as the upload lasts
   *   as long as the source takes to send the stream
   */
  async putBlobFromStream(
    historyId: string,
    hash: string,
    stream: Readable,
    byteLength: number,
    { timeoutMs }: { timeoutMs?: number } = {}
  ): Promise<void> {
    await this._putBlob(historyId, hash, byteLength, () => stream, {
      retry: false,
      timeoutMs,
    })
  }

  /**
   * Commit changes on top of version `endVersion`.
   *
   * Deliberately **not** wrapped in withRetry: a lost response does not say
   * whether the commit landed, and resubmitting a change that did land applies
   * its moves and deletes twice. A caller that gets `ambiguous` has to read
   * back what landed before sending the change again.
   *
   * @param endVersion - the version the changes apply to
   * @param opts.projectId - the mongo project id, which is what history
   *   announces the committed changes to the project's connected editors on.
   *   Required rather than optional: history-v1 is keyed by the history id and
   *   cannot work the channel out for itself, so a caller that leaves it out
   *   writes changes no open editor is told about -- and at the stages where
   *   the editor reads the project from history, nothing else would tell it
   *   either.
   * @param opts.timeoutMs - for a commit bigger than an editor's, which history
   *   takes longer to check
   */
  async submitChanges(
    historyId: string,
    rawChanges: object[],
    endVersion: number,
    {
      projectId,
      timeoutMs = SUBMIT_CHANGES_TIMEOUT_MS,
    }: { projectId: string; timeoutMs?: number }
  ): Promise<SubmitChangesResult> {
    if (!projectId) {
      // Checked for untyped callers: history would read "undefined" and answer
      // 422, which looks just like a stale version.
      throw new OError('submitChanges requires a projectId', {
        historyId,
        endVersion,
      })
    }
    const url = this._url(historyId, 'changes')
    url.searchParams.set('end_version', String(endVersion))
    url.searchParams.set('projectId', projectId)
    try {
      await instrumentedRequest('submitChanges', () =>
        fetchNothing(url, {
          method: 'POST',
          json: rawChanges,
          basicAuth: this.basicAuth,
          signal: AbortSignal.timeout(timeoutMs),
        })
      )
      return { status: 'created' }
    } catch (err) {
      const status = getStatus(err)
      if (status === 401 || status === 403) {
        // Credentials, not content. Reporting this as a rejection would let a
        // misconfigured deployment call every commit a rejection and write
        // nothing at all.
        throw OError.tag(err, 'history rejected the credentials', {
          historyId,
          endVersion,
        })
      }
      if (status != null && status >= 400 && status < 500) {
        return { status: 'rejected', httpStatus: status, err: err as Error }
      }
      return {
        status: 'ambiguous',
        // Everything the request path throws is an Error.
        err: OError.tag(err as Error, 'history commit outcome unknown', {
          historyId,
          endVersion,
        }),
      }
    }
  }
}

/**
 * @param version - how far into the chunk to apply, null for all of it
 * @throws {VersionOutOfBoundsError} when the chunk does not reach the version
 */
function _foldChunk(
  historyId: string,
  raw: RawChunkResponse,
  version: number | null
): HistorySnapshot {
  const chunk = Chunk.fromRaw(raw.chunk)
  const startVersion = chunk.getStartVersion()
  const all = chunk.getChanges()
  const count = version == null ? all.length : version - startVersion
  if (count < 0 || count > all.length) {
    throw new VersionOutOfBoundsError(
      'history chunk does not cover the requested version',
      { historyId, version, startVersion, changes: all.length }
    )
  }
  const changes = all.slice(0, count)
  const snapshot = chunk.getSnapshot()
  snapshot.applyAll(changes)
  return {
    snapshot,
    version: startVersion + count,
    changes,
    timestamp: snapshot.getTimestamp(),
  }
}
