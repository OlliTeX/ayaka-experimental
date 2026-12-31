import {
  BlobStoreBase,
  Change,
  Chunk,
  Snapshot,
  File,
} from '@overleaf/editor-core'
import type {
  RawLoadedChange,
  RawLoadedChunk,
} from '@overleaf/editor-core/lib/types'
import { FetchError, getJSON, postJSON } from '@/infrastructure/fetch-json'
import OError from '@overleaf/o-error'
import getMeta from '@/utils/meta'
import path from 'path-browserify'
import { type BlobCache, noBlobCache } from '@/infrastructure/offline-mode'

/**
 * How many blobs to fetch at once when loading a snapshot's contents.
 */
export const DOWNLOAD_BLOBS_CONCURRENCY = 10

export type SnapshotBlobStore = BlobStoreBase & {
  fetchString(hash: string, options?: { maxSize?: number }): Promise<string>
  /** The largest blob the device keeps: one larger is always fetched. */
  largestKept(): number
}

/**
 * The text of the first `maxSize` bytes, which is what a ranged read of the same
 * content answers: the limit a caller passes is the blob's, so content held in memory
 * has to be cut the same way to mean the same thing. A trailing byte sequence the cut
 * runs through decodes as U+FFFD, as it does over the wire.
 */
function firstBytesOf(text: string, maxSize: number): string {
  const bytes = new TextEncoder().encode(text)
  if (bytes.length <= maxSize) {
    return text
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    bytes.subarray(0, maxSize)
  )
}

/**
 * The files of a project, read out of one snapshot of it.
 *
 * `ProjectSnapshot` below is this over a copy it fetches and keeps up to date; a
 * project whose files history owns is read out of the editor's own snapshot instead.
 */
export class ProjectFiles {
  constructor(
    protected snapshot: Snapshot,
    protected blobStore: SnapshotBlobStore
  ) {}

  /**
   * Get the list of paths to editable docs.
   */
  getDocPaths(): string[] {
    const allPaths = this.snapshot.getFilePathnames()
    return allPaths.filter(path => this.snapshot.getFile(path)?.isEditable())
  }

  /**
   * Get the list of paths to binary files.
   */
  getBinaryFilePathsWithHash(): { path: string; hash: string; size: number }[] {
    const allPaths = this.snapshot.getFilePathnames()
    const paths = []
    for (const path of allPaths) {
      const file = this.snapshot.getFile(path)
      if (file == null || file.isEditable()) {
        continue
      }
      const hash = file.getHash()
      const size = file.getByteLength()
      if (hash == null) {
        continue
      }
      if (size == null) {
        continue
      }
      paths.push({ path, hash, size })
    }
    return paths
  }

  /**
   * Use an algorithm similar to Kpathsea to locate files in the project snapshot:
   *
   * 1. look for the exact path relative to the root path
   * 2. look for the path + extension relative to the root path
   * 3. look for the exact path relative to the current path
   * 4. look for the path + extension relative to the current path
   */
  locateFile(filePath: string, currentPath = '/', extensions = ['.tex']) {
    // ignore absolute paths
    if (filePath.startsWith('/')) {
      return null
    }

    const snapshotPaths = new Set(this.snapshot.getFilePathnames())

    const basePaths = [
      // relative to the root of the compile directory
      '/',
    ]

    if (currentPath !== '/') {
      // relative to the current directory
      basePaths.push(currentPath)
    }

    const extensionsToTest = ['', ...extensions]

    for (const basePath of basePaths) {
      for (const extension of extensionsToTest) {
        const pathname = path.resolve(basePath, `${filePath}${extension}`)
        const snapshotPath = pathname.substring(1) // remove leading slash
        if (snapshotPaths.has(snapshotPath)) {
          return snapshotPath
        }
      }
    }

    return null
  }

  /**
   * Get the doc content at the given path.
   */
  getDocContents(path: string): string | null {
    const file = this.snapshot.getFile(path)
    if (file == null) {
      return null
    }
    return file.getContent({ filterTrackedDeletes: true }) ?? null
  }

  async getBinaryFileContents(
    path: string,
    options?: { maxSize?: number }
  ): Promise<any> {
    const file = this.snapshot.getFile(path)
    const hash = file?.getHash()
    const byteLength = file?.getByteLength()
    if (hash == null) {
      return null
    }
    if (byteLength == null) {
      return null
    }
    if (options?.maxSize != null && byteLength > options?.maxSize) {
      const blobStoreOptions = { maxSize: options.maxSize }
      // Straight to fetchString: a binary file large enough to be read with a size
      // limit is never the empty content the base class answers for.
      return await this.blobStore.fetchString(hash, blobStoreOptions)
    }
    return await this.blobStore.getString(hash)
  }

  getFileByteLength(path: string): number | null {
    return this.snapshot.getFile(path)?.getByteLength() ?? null
  }

  async getFileBytes(path: string): Promise<Uint8Array | null> {
    const file = this.snapshot.getFile(path)
    if (file == null) {
      return null
    }
    const content = file.getContent({ filterTrackedDeletes: true })
    if (content != null) {
      return new TextEncoder().encode(content)
    }
    const hash = file.getHash()
    if (hash == null) {
      return null
    }
    return await this.blobStore.fetchBytes(hash)
  }

  async getFileText(
    path: string,
    options?: { maxSize?: number }
  ): Promise<string | null> {
    const file = this.snapshot.getFile(path)
    if (file == null) {
      return null
    }
    const content = file.getContent({ filterTrackedDeletes: true })
    if (content != null) {
      return options?.maxSize == null
        ? content
        : firstBytesOf(content, options.maxSize)
    }
    const hash = file.getHash()
    if (hash == null) {
      return null
    }
    const byteLength = file.getByteLength()
    if (
      options?.maxSize != null &&
      byteLength != null &&
      byteLength > options.maxSize
    ) {
      // A prefix is never kept, so one small enough to keep is read whole and cut here.
      if (byteLength > this.blobStore.largestKept()) {
        return await this.blobStore.fetchString(hash, {
          maxSize: options.maxSize,
        })
      }
      return firstBytesOf(await this.blobStore.getString(hash), options.maxSize)
    }
    return await this.blobStore.getString(hash)
  }

  getDocs(): Map<string, File> {
    const files = new Map()
    for (const path of this.snapshot.getFilePathnames()) {
      const file = this.snapshot.getFile(path)
      if (file?.isEditable()) {
        files.set(path, file)
      }
    }
    return files
  }
}

/**
 * Project snapshot container with on-demand refresh
 */
export class ProjectSnapshot extends ProjectFiles {
  private projectId: string
  private version: number
  private refreshPromise: Promise<void>
  private initialized: boolean
  private refreshing: boolean
  private queued: boolean

  constructor(projectId: string, blobs: BlobCache = noBlobCache) {
    super(new Snapshot(), new SimpleBlobStore(projectId, blobs))
    this.projectId = projectId
    this.version = 0
    this.refreshPromise = Promise.resolve()
    this.initialized = false
    this.refreshing = false
    this.queued = false
  }

  /**
   * Request a refresh of the snapshot.
   *
   * When the returned promise resolves, the snapshot is guaranteed to have been
   * updated at least to the version of the document that was current when the
   * function was called.
   */
  async refresh() {
    if (this.queued) {
      await this.refreshPromise
    } else if (this.refreshing) {
      this.refreshPromise = this.queueRefresh()
      await this.refreshPromise
    } else {
      this.refreshPromise = this.startRefresh()
      await this.refreshPromise
    }
  }

  /**
   * Immediately start a refresh
   */
  private async startRefresh() {
    this.refreshing = true
    try {
      if (!this.initialized) {
        await this.initialize()
      } else {
        await this.loadChanges()
      }
    } finally {
      this.refreshing = false
    }
  }

  /**
   * Queue a refresh after the currently running refresh
   */
  private async queueRefresh() {
    this.queued = true
    try {
      await this.refreshPromise
    } catch {
      // Ignore errors
    }
    this.queued = false
    await this.startRefresh()
  }

  /**
   * Initialize the snapshot using the project's latest chunk.
   *
   * This is run on the first refresh.
   */
  private async initialize() {
    await flushHistory(this.projectId)
    const chunk = await fetchLatestChunk(this.projectId)
    this.snapshot = chunk.getSnapshot()
    this.snapshot.applyAll(chunk.getChanges())
    this.version = chunk.getEndVersion()
    await this.loadDocs()
    this.initialized = true
  }

  /**
   * Apply changes since the last refresh.
   *
   * This is run on the second and subsequent refreshes
   */
  private async loadChanges() {
    await flushHistory(this.projectId)
    let hasMore = true
    while (hasMore) {
      const response = await fetchLatestChanges(this.projectId, this.version)
      const changes = response.changes
      this.snapshot.applyAll(changes)
      this.version += changes.length
      hasMore = response.hasMore
    }

    await this.loadDocs()
  }

  /**
   * Load all editable docs in the snapshot.
   *
   * This is done by converting any lazy file data into an "eager" file data. If
   * a doc is already loaded, the load is a no-op.
   */
  private async loadDocs() {
    await this.snapshot
      .getFileMap()
      .mapAsync(async (file: File | null | undefined) => {
        if (!file?.isEditable()) return
        await file.load('eager', this.blobStore)
      }, DOWNLOAD_BLOBS_CONCURRENCY)
  }
}

/**
 * Blob store that fetches blobs from the history service
 */
export class SimpleBlobStore extends BlobStoreBase {
  private projectId: string
  private blobs: BlobCache

  /** Reads through `blobs` first, the editor session's cache. */
  constructor(projectId: string, blobs: BlobCache = noBlobCache) {
    super()
    this.projectId = projectId
    this.blobs = blobs
  }

  largestKept(): number {
    return this.blobs.largestKept()
  }

  async fetchString(
    hash: string,
    options?: { maxSize?: number }
  ): Promise<string> {
    return await fetchBlob(this.projectId, this.blobs, hash, options)
  }

  async fetchBytes(hash: string): Promise<Uint8Array> {
    return await fetchBlobBytes(this.projectId, this.blobs, hash)
  }
}

async function flushHistory(projectId: string) {
  await postJSON(`/project/${projectId}/flush`)
}

export async function fetchLatestChunk(projectId: string): Promise<Chunk> {
  const response = await getJSON<{ chunk: RawLoadedChunk }>(
    `/project/${projectId}/latest/history`
  )
  return Chunk.fromRaw(response.chunk)
}

type FetchLatestChangesResponse = {
  changes: Change[]
  hasMore: boolean
}

type FetchLatestChangesApiResponse = {
  changes: RawLoadedChange[]
  hasMore: boolean
}

export class VersionOutsideCurrentChunkError extends OError {}

function readsCurrentChunkOnly(): boolean {
  return getMeta('ol-isRestrictedTokenMember')
}

/** One page of changes after `version`, in the form the server sent them. */
async function fetchRawChangesPage(
  projectId: string,
  version: number
): Promise<FetchLatestChangesApiResponse> {
  if (readsCurrentChunkOnly()) {
    try {
      const response = await getJSON<{ changes: RawLoadedChange[] }>(
        `/project/${projectId}/changes-current-chunk?since=${version}`
      )
      return { changes: response.changes, hasMore: false }
    } catch (error) {
      if (error instanceof FetchError && error.response?.status === 409) {
        throw new VersionOutsideCurrentChunkError(
          'history has moved past the version this session is on',
          { projectId, version },
          error
        )
      }
      throw error
    }
  }

  return await getJSON<FetchLatestChangesApiResponse>(
    `/project/${projectId}/changes?since=${version}`
  )
}

/**
 * Fetch every change after `version`, following the pagination. Raw, because
 * the project-level history-OT client deserializes only the changes it
 * applies. No history flush first: at the stages this is used at, changes go
 * straight to history.
 */
export async function fetchRawChangesSince(
  projectId: string,
  version: number
): Promise<RawLoadedChange[]> {
  const all: RawLoadedChange[] = []
  let since = version
  let hasMore = true
  while (hasMore) {
    const page = await fetchRawChangesPage(projectId, since)
    // An empty page with `hasMore` set would otherwise loop forever.
    if (page.changes.length === 0) break
    all.push(...page.changes)
    since += page.changes.length
    hasMore = page.hasMore
  }
  return all
}

async function fetchLatestChanges(
  projectId: string,
  version: number
): Promise<FetchLatestChangesResponse> {
  const { changes, hasMore } = await fetchRawChangesPage(projectId, version)
  return {
    changes: changes.map(Change.fromRaw).filter(change => change != null),
    hasMore,
  }
}

async function fetchBlobBytes(
  projectId: string,
  blobs: BlobCache,
  hash: string,
  options?: { maxSize?: number }
): Promise<Uint8Array> {
  const url = `/project/${projectId}/blob/${hash}`
  let fetchOpts
  if (options?.maxSize === 0) {
    return new Uint8Array()
  }
  if (hash === File.EMPTY_FILE_HASH) {
    // The hash of empty content: nothing to ask the server for, and a new empty doc
    // references it before anything is stored under it. history-v1 does the same.
    return new Uint8Array()
  }
  if (options?.maxSize) {
    fetchOpts = {
      headers: {
        Range: `bytes=0-${options.maxSize - 1}`,
      },
    }
  }
  // A prefix is never stored: under the blob's own hash it could not be told apart
  // from the whole of it. It is still served from the cache where the whole blob is
  // there, which keeps a large cached file readable with no connection.
  const wholeBlob = !options?.maxSize

  const cached = await blobs.read(hash)
  if (cached) {
    return wholeBlob ? cached : cached.slice(0, options!.maxSize)
  }

  const res = await fetch(url, fetchOpts)
  if (!res.ok) {
    throw new FetchError('Failed to fetch blob', url, undefined, res)
  }
  const buffer = await res.arrayBuffer()

  if (wholeBlob) {
    // Stored as bytes, which is what the server sent and what binary content needs.
    // Not awaited: `keep` logs its own failures and nothing here waits on it.
    blobs.keep(hash, buffer).catch(() => {})
  }

  return new Uint8Array(buffer)
}

async function fetchBlob(
  projectId: string,
  blobs: BlobCache,
  hash: string,
  options?: { maxSize?: number }
): Promise<string> {
  // Not res.text(): it strips a UTF-8 BOM, which the server counts in
  // stringLength, and operations built against that length would then fail to
  // apply.
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    await fetchBlobBytes(projectId, blobs, hash, options)
  )
}
