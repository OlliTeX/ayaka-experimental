/**
 * Manage {@link Chunk} and {@link History} storage.
 *
 * For storage, chunks are immutable. If we want to update a project with new
 * changes, we create a new chunk record and History object and delete the old
 * ones. If we compact a project's history, we similarly destroy the old chunk
 * (or chunks) and replace them with a new one. This is helpful when using S3,
 * because it guarantees only eventual consistency for updates but provides
 * stronger consistency guarantees for object creation.
 *
 * When a chunk record in the database is removed, we save its ID for later
 * in the `old_chunks` table, rather than deleting it immediately. This lets us
 * use batch deletion to reduce the number of delete requests to S3.
 *
 * The chunk store also caches data about which blobs are referenced by each
 * chunk, which allows us to find unused blobs without loading all of the data
 * for all projects from S3. Whenever we create a chunk, we also insert records
 * into the `chunk_blobs` table, to help with this bookkeeping.
 */
import Settings from '@overleaf/settings'

import OError from '@overleaf/o-error'
import metrics from '@overleaf/metrics'
import {
  AddFileOperation,
  Change,
  Chunk,
  File,
  History,
  isDocumentMetadata,
  Origin,
  Snapshot,
  withDocumentMetadataFlag,
} from '@overleaf/editor-core'
import assert from '../assert.ts'
import BatchBlobStore from '../batch_blob_store.ts'
import { BlobStore, getActiveGlobalBlobIfExist } from '../blob_store/index.ts'
import { historyStore } from '../history_store.ts'
import * as mongoBackend from './mongo.ts'
import * as postgresBackend from './postgres.ts'
import * as redisBackend from './redis.ts'
import {
  ChunkVersionConflictError,
  VersionOutOfBoundsError,
  VersionOutsideCurrentChunkError,
} from './errors.ts'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { blobHashFromString } from '@overleaf/editor-core/lib/blob_utils.js'
import type { Blob, Operation } from '@overleaf/editor-core'
import type {
  BlobStore as CoreBlobStore,
  RawFile,
  ReadonlyBlobStore,
} from '@overleaf/editor-core/lib/types'
import type { ObjectId } from 'mongodb'
import type {
  ChunkRecord,
  ConfirmCreateOptions,
  ConfirmUpdateOptions,
  OldChunk,
} from './types.ts'

export type { ChunkRecord, OldChunk } from './types.ts'

type Backend = typeof postgresBackend | typeof mongoBackend

type LoadOptions = {
  /** only include persisted changes */
  persistedOnly?: boolean
}

const DEFAULT_DELETE_BATCH_SIZE = Settings.maxDeleteKeys
const DEFAULT_DELETE_TIMEOUT_SECS = 3000 // 50 minutes
const DEFAULT_DELETE_MIN_AGE_SECS = 86400 // 1 day

/**
 * Create the initial chunk for a project.
 */
export async function initializeProject(
  projectId?: string | null,
  snapshot?: Snapshot | null
): Promise<string> {
  if (projectId != null) {
    assert.projectId(projectId, 'bad projectId')
  } else {
    projectId = await postgresBackend.generateProjectId()
  }

  if (snapshot != null) {
    assert.instance(snapshot, Snapshot, 'bad snapshot')
  } else {
    snapshot = new Snapshot()
  }

  const blobStore = new BlobStore(projectId)
  await blobStore.initialize()

  const backend = getBackend(projectId)
  const chunkRecord = await backend.getLatestChunk(projectId)
  if (chunkRecord != null) {
    throw new AlreadyInitialized(projectId)
  }

  const history = new History(snapshot, [])
  const chunk = new Chunk(history, 0)
  await create(projectId, chunk)
  return projectId
}

/**
 * A BatchBlobStore that also proxies getString()/getObject(), so it can be
 * used for eager-loading file content (not just blob metadata).
 */
class BatchBlobStoreWithContent extends BatchBlobStore {
  declare blobStore: BlobStore

  constructor(blobStore: BlobStore) {
    super(blobStore)
  }

  getString(hash: string): Promise<string> {
    return this.blobStore.getString(hash)
  }

  getObject<T = unknown>(hash: string): Promise<T> {
    return this.blobStore.getObject(hash)
  }
}

/**
 * BlobStore that limits concurrent uploads of the same content (by hash).
 *
 * This helps us avoid GCS mutation rate limits when cloning projects with many identical files.
 */
class SharedPutBlobStore extends BlobStore {
  #puts = new Map<string, Promise<Blob>>()

  putString(string: string): Promise<Blob> {
    const hash = blobHashFromString(string)
    let put = this.#puts.get(hash)
    if (!put) {
      put = super.putString(string)
      this.#puts.set(hash, put)
    }
    return put
  }
}

/**
 * Return a copy of file with any ranges removed.
 */
async function withoutRanges(
  file: File,
  blobStore: ReadonlyBlobStore
): Promise<File> {
  if (!file.isEditable()) return file
  // A lazy loaded document that is safe to copy doesn't need eager loading
  if (safeToCopyByHash(file, false)) return file
  const stringFileData = await file.loadEager(blobStore)
  const content = stringFileData.getContent({ filterTrackedDeletes: true })
  return File.fromString(content, file.getMetadata())
}

function safeToCopyByHash(file: File, cloneRanges: boolean): boolean {
  // There could be pending updates, or we could be an eager loaded document
  if (!file.getHash()) return false
  // There could be tracked deletes that need to be filtered out
  if (file.getRangesHash() && !cloneRanges) return false
  return true
}

function blobNeedsCopy(hash: string): boolean {
  if (hash === File.EMPTY_FILE_HASH) return false
  if (getActiveGlobalBlobIfExist(hash)) return false
  return true
}

export async function cloneProjectShallow(
  sourceProjectId: string,
  targetProjectId: string,
  cloneRanges: boolean = false,
  userId?: string,
  rootDocPathname?: string
): Promise<{ snapshot: Snapshot; storedFiles: Record<string, RawFile> }> {
  assert.projectId(targetProjectId, 'bad target projectId')
  assert.projectId(sourceProjectId, 'bad source projectId')

  const sourceChunk = await loadLatest(sourceProjectId)
  const snapshot = sourceChunk.getSnapshot()
  snapshot.applyAll(sourceChunk.getChanges())
  const pathnames = snapshot.getFilePathnames()

  // Projects whose history predates the `main` flag only name their root doc in
  // mongo, which the clone cannot read.
  if (rootDocPathname && !snapshot.getPathnameWithDocFlag('main')) {
    const rootDoc = snapshot.getFile(rootDocPathname)
    if (rootDoc?.isEditable() && isDocumentMetadata(rootDoc.getMetadata())) {
      rootDoc.setMetadata(
        withDocumentMetadataFlag(rootDoc.getMetadata(), 'main', true)
      )
    }
  }

  const blobHashes = new Set<string>()
  for (const pathname of pathnames) {
    const file = snapshot.getFile(pathname)
    if (!file) continue
    const hash = file.getHash()
    const rangesHash = file.getRangesHash()
    if (safeToCopyByHash(file, cloneRanges)) {
      if (hash && blobNeedsCopy(hash)) blobHashes.add(hash)
      if (rangesHash && blobNeedsCopy(rangesHash)) blobHashes.add(rangesHash)
    }
  }

  const sourceBlobStore = new BlobStore(sourceProjectId)
  const cachedSourceBlobStore = new BatchBlobStoreWithContent(sourceBlobStore)
  await cachedSourceBlobStore.preload([...blobHashes])
  const blobs = await Promise.all(
    [...blobHashes].map(hash => cachedSourceBlobStore.getBlob(hash))
  )
  await promiseMapWithLimit(50, blobs, blob =>
    // FIXME: handle a blob that was not found instead of casting; the runtime assert in copyBlob is a weaker check
    // copyBlob asserts that the blob was found
    sourceBlobStore.copyBlob(blob as Blob, targetProjectId)
  )

  // Find files that have no hash (meaning they are modified) and eager load them
  await promiseMapWithLimit(50, pathnames, async pathname => {
    const file = snapshot.getFile(pathname)
    if (!file) return
    if (!safeToCopyByHash(file, cloneRanges)) {
      await file.load('eager', cachedSourceBlobStore)
    }
  })

  const targetBlobStore = new SharedPutBlobStore(targetProjectId)

  const operations: Operation[] = []
  const storedFiles: Record<string, RawFile> = {}
  await promiseMapWithLimit(50, pathnames, async pathname => {
    const file = snapshot.getFile(pathname)
    if (!file) return
    const fileForHistory = cloneRanges
      ? file
      : await withoutRanges(file, cachedSourceBlobStore)
    const rawFile = await fileForHistory.store(
      // FIXME: fix the BlobStore types (getBlob may resolve to undefined) instead of casting
      // getBlob may resolve to undefined for a missing blob, which callers treat like null
      targetBlobStore as CoreBlobStore
    )
    storedFiles[pathname] = rawFile
    const hashFile = File.fromRaw(rawFile)
    operations.push(new AddFileOperation(pathname, hashFile))
  })

  const change = new Change(
    operations,
    new Date(),
    [],
    new Origin('project-duplication'),
    userId ? [userId] : []
  )
  const history = new History(new Snapshot(), [change])
  const chunk = new Chunk(history, 0)
  await update(targetProjectId, chunk)

  await snapshot.loadFiles('eager', cachedSourceBlobStore)

  return { snapshot, storedFiles }
}

/**
 * Clone the project data.
 */
export async function cloneProject(
  sourceProjectId: string,
  targetProjectId: string,
  onProgress: (message: string) => void,
  signal: AbortSignal
): Promise<void> {
  assert.projectId(targetProjectId, 'bad target projectId')
  assert.projectId(sourceProjectId, 'bad source projectId')

  onProgress('existing history: checking')
  const backend = getBackend(targetProjectId)
  const chunkRecord = await backend.getLatestChunk(targetProjectId)
  if (!chunkRecord) {
    onProgress('existing history: not found, aborting')
    throw new OError('target project is not initialized yet')
  }
  if (chunkRecord?.endVersion > 0) {
    onProgress('existing history: found changes, aborting')
    throw new AlreadyInitialized(targetProjectId)
  }

  onProgress('existing history: deleting empty chunk')
  await backend.deleteChunk(targetProjectId, chunkRecord.id)
  onProgress('existing history: deleted empty chunk')

  async function cloneBlobs() {
    onProgress('cloning blobs metadata: pending')
    const blobStore = new BlobStore(targetProjectId)
    await blobStore.clone(sourceProjectId, onProgress, signal)
    onProgress('cloning blobs metadata: done')
  }

  async function cloneChunks() {
    onProgress('cloning chunks metadata: pending')
    const chunkIds = await backend.clone(sourceProjectId, targetProjectId)
    onProgress(`chunks-metadata-imported: ${chunkIds.size}`)
    let done = 0
    await promiseMapWithLimit(
      50,
      Array.from(chunkIds.entries()),
      async ([sourceChunkId, targetChunkId]) => {
        if (signal.aborted) return
        await historyStore.cloneChunk(
          sourceProjectId,
          sourceChunkId,
          targetProjectId,
          targetChunkId
        )
        done++
        onProgress(`chunks-copied: ${done}`)
      }
    )
    onProgress('cloning chunks metadata: done')
  }

  await Promise.all([cloneBlobs(), cloneChunks()])
}

/**
 * Load the blobs referenced in the given history
 */
async function lazyLoadHistoryFiles(
  history: History,
  batchBlobStore: BatchBlobStore
): Promise<void> {
  const blobHashes = new Set<string>()
  history.findBlobHashes(blobHashes)

  await batchBlobStore.preload(Array.from(blobHashes))
  // FIXME: fix editor-core's ReadonlyBlobStore parameter type so this store fits without a cast
  // lazy loading only calls getBlob, which editor-core's ReadonlyBlobStore parameter does not describe
  await history.loadFiles(
    'lazy',
    batchBlobStore as unknown as ReadonlyBlobStore
  )
}

/**
 * Load the latest Chunk stored for a project, including blob metadata.
 */
export async function getLatestChunkMetadata(
  projectId: string,
  opts?: { readOnly?: boolean }
): Promise<ChunkRecord> {
  assert.projectId(projectId, 'bad projectId')

  const backend = getBackend(projectId)
  const chunkMetadata = await backend.getLatestChunk(projectId, opts)
  if (chunkMetadata == null) {
    throw new Chunk.NotFoundError(projectId)
  }
  return chunkMetadata
}

/**
 * Get the latest version of a project's history, including changes not yet
 * persisted, without loading the chunk.
 */
export async function getHeadVersion(projectId: string): Promise<number> {
  assert.projectId(projectId, 'bad projectId')

  const bufferedVersion = await redisBackend.getHeadVersion(projectId)
  if (bufferedVersion != null) {
    return bufferedVersion
  }
  const { endVersion } = await getLatestChunkMetadata(projectId)
  return endVersion
}

/**
 * Load the latest Chunk stored for a project, including blob metadata.
 */
export async function loadLatest(
  projectId: string,
  opts: LoadOptions = {}
): Promise<Chunk> {
  const chunkMetadata = await getLatestChunkMetadata(projectId)
  const rawHistory = await historyStore.loadRaw(projectId, chunkMetadata.id)
  const history = History.fromRaw(rawHistory)

  if (!opts.persistedOnly) {
    const nonPersistedChanges = await getChunkExtension(
      projectId,
      chunkMetadata.endVersion
    )
    history.pushChanges(nonPersistedChanges)
  }

  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)
  await lazyLoadHistoryFiles(history, batchBlobStore)
  return new Chunk(history, chunkMetadata.startVersion)
}

/**
 * Load the the chunk that contains the given version, including blob metadata.
 *
 * With opts.preferNewer, if the version is at the boundary of two chunks, return the newer chunk.
 */
export async function loadAtVersion(
  projectId: string,
  version: number,
  opts: LoadOptions & { preferNewer?: boolean } = {}
): Promise<Chunk> {
  assert.projectId(projectId, 'bad projectId')
  assert.integer(version, 'bad version')

  const backend = getBackend(projectId)
  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)
  const latestChunkMetadata = await getLatestChunkMetadata(projectId)

  // When loading a chunk for a version there are three cases to consider:
  // 1. If `persistedOnly` is true, we always use the requested version
  //  to fetch the chunk.
  // 2. If `persistedOnly` is false and the requested version is in the
  //  persisted chunk version range, we use the requested version.
  // 3. If `persistedOnly` is false and the requested version is ahead of
  //  the persisted chunk versions, we fetch the latest chunk and see if
  //  the non-persisted changes include the requested version.
  const targetChunkVersion = opts.persistedOnly
    ? version
    : Math.min(latestChunkMetadata.endVersion, version)

  const chunkRecord = await backend.getChunkForVersion(
    projectId,
    targetChunkVersion,
    {
      preferNewer: opts.preferNewer,
    }
  )
  const rawHistory = await historyStore.loadRaw(projectId, chunkRecord.id)
  const history = History.fromRaw(rawHistory)
  const startVersion = chunkRecord.endVersion - history.countChanges()

  if (!opts.persistedOnly) {
    // Try to extend the chunk with any non-persisted changes that
    // follow the chunk's end version.
    const nonPersistedChanges = await getChunkExtension(
      projectId,
      chunkRecord.endVersion
    )
    history.pushChanges(nonPersistedChanges)

    // Check that the changes do actually contain the requested version
    if (version > chunkRecord.endVersion + nonPersistedChanges.length) {
      throw new Chunk.VersionNotFoundError(projectId, version)
    }
  }

  await lazyLoadHistoryFiles(history, batchBlobStore)
  return new Chunk(history, startVersion)
}

/**
 * Load the chunk that contains the version that was current at the given
 * timestamp, including blob metadata.
 */
export async function loadAtTimestamp(
  projectId: string,
  timestamp: Date,
  opts: LoadOptions = {}
): Promise<Chunk> {
  assert.projectId(projectId, 'bad projectId')
  assert.date(timestamp, 'bad timestamp')

  const backend = getBackend(projectId)
  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)

  const chunkRecord = await backend.getChunkForTimestamp(projectId, timestamp)
  const rawHistory = await historyStore.loadRaw(projectId, chunkRecord.id)
  const history = History.fromRaw(rawHistory)
  const startVersion = chunkRecord.endVersion - history.countChanges()

  if (!opts.persistedOnly) {
    const nonPersistedChanges = await getChunkExtension(
      projectId,
      chunkRecord.endVersion
    )
    history.pushChanges(nonPersistedChanges)
  }

  await lazyLoadHistoryFiles(history, batchBlobStore)
  return new Chunk(history, startVersion)
}

/** Get the changes since a given version (since), including non-persisted changes.
 * Note that if there are multiple chunks since the given version, the changes from
 * the first chunk will be returned with a hasMore flag to indicate that there are
 * more changes available.   The 'since' version is exclusive.
 */
export async function getChangesSinceVersion(
  projectId: string,
  since: number
): Promise<{ changes: Change[]; hasMore: boolean }> {
  assert.projectId(projectId, 'bad projectId')
  assert.integer(since, 'bad since version')

  // First try to get changes directly from Redis buffer
  const result = await redisBackend.getChangesSinceVersion(projectId, since)
  if (result.status === 'ok') {
    // Successfully got changes from Redis, no more changes available beyond what Redis has
    metrics.inc('chunk_store.get_changes_since_version', 1, {
      source: 'redis',
      hasMore: 'false',
      status: result.status,
    })
    return { changes: result.changes || [], hasMore: false }
  }

  // If status is 'not_found' or 'out_of_bounds', fall through to chunk-based approach
  const chunk = await loadAtVersion(projectId, since, {
    preferNewer: true,
  })

  // Validate that 'since' is within the bounds of the chunk
  if (since < chunk.getStartVersion()) {
    throw new VersionOutOfBoundsError('Chunk does not include since version', {
      projectId,
      since,
    })
  }
  // Extract the changes after 'since' from the chunk
  const changes = chunk.getChanges().slice(since - chunk.getStartVersion())

  // Check if there are more changes beyond the current chunk
  const latestChunkMetadata = await getLatestChunkMetadata(projectId)
  const hasMore = latestChunkMetadata.endVersion > chunk.getEndVersion()
  metrics.inc('chunk_store.get_changes_since_version', 1, {
    source: 'gcs',
    hasMore: hasMore ? 'true' : 'false',
    status: result.status,
  })
  return { changes, hasMore }
}

/**
 * Like `getChangesSinceVersion`, but refuses a version before the current chunk
 * rather than reading earlier chunks. The 'since' version is exclusive.
 */
export async function getChangesInCurrentChunk(
  projectId: string,
  since: number
): Promise<Change[]> {
  assert.projectId(projectId, 'bad projectId')
  assert.integer(since, 'bad since version')

  // Before the buffer: persisting keeps the last changes there for clients
  // catching up, so after a rollover it answers versions an earlier chunk holds.
  const { startVersion } = await getLatestChunkMetadata(projectId)
  if (since < startVersion) {
    metrics.inc('chunk_store.get_changes_in_current_chunk', 1, {
      source: 'metadata',
      status: 'outside_current_chunk',
    })
    throw new VersionOutsideCurrentChunkError(
      'version is not in the current chunk',
      { projectId, since, startVersion }
    )
  }

  const result = await redisBackend.getChangesSinceVersion(projectId, since)
  if (result.status === 'ok') {
    metrics.inc('chunk_store.get_changes_in_current_chunk', 1, {
      source: 'redis',
      status: 'ok',
    })
    return result.changes || []
  }
  const chunk = await loadLatest(projectId)
  if (since > chunk.getEndVersion()) {
    throw new Chunk.VersionNotFoundError(projectId, since)
  }
  // A rollover since the metadata was read.
  if (since < chunk.getStartVersion()) {
    metrics.inc('chunk_store.get_changes_in_current_chunk', 1, {
      source: 'gcs',
      status: 'outside_current_chunk',
    })
    throw new VersionOutsideCurrentChunkError(
      'version is not in the current chunk',
      { projectId, since, startVersion: chunk.getStartVersion() }
    )
  }
  metrics.inc('chunk_store.get_changes_in_current_chunk', 1, {
    source: 'gcs',
    status: 'ok',
  })
  return chunk.getChanges().slice(since - chunk.getStartVersion())
}

/**
 * Store the chunk and insert corresponding records in the database.
 */
export async function create(
  projectId: string,
  chunk: Chunk,
  earliestChangeTimestamp?: Date
): Promise<void> {
  assert.projectId(projectId, 'bad projectId')
  assert.instance(chunk, Chunk, 'bad chunk')
  assert.maybe.date(earliestChangeTimestamp, 'bad timestamp')

  const backend = getBackend(projectId)
  const chunkStart = chunk.getStartVersion()

  const opts: ConfirmCreateOptions = {}
  if (chunkStart > 0) {
    const oldChunk = await backend.getChunkForVersion(projectId, chunkStart)

    if (oldChunk.endVersion !== chunkStart) {
      throw new ChunkVersionConflictError(
        'unexpected end version on chunk to be updated',
        {
          projectId,
          expectedVersion: chunkStart,
          actualVersion: oldChunk.endVersion,
        }
      )
    }

    opts.oldChunkId = oldChunk.id
  }
  if (earliestChangeTimestamp != null) {
    opts.earliestChangeTimestamp = earliestChangeTimestamp
  }

  const chunkId = await uploadChunk(projectId, chunk)
  await backend.confirmCreate(projectId, chunk, chunkId, opts)
}

/**
 * Drop the historyClientId from all but each client's latest change.
 *
 * The id only matters while its change could still be resent, and a client
 * waiting on an acknowledgement recognises its latest change on read-back by
 * it. This runs on the whole chunk rather than per persisted batch, so
 * extending a chunk moves the id forward to the change that is actually latest.
 *
 * The chunk is modified in place.
 */
function trimHistoryClientIds(chunk: Chunk): void {
  const changes = chunk.getHistory().getChanges()
  const seen = new Set<string>()

  for (let i = changes.length - 1; i >= 0; i--) {
    const origin = changes[i].getOrigin()
    if (!origin) continue
    const historyClientId = origin.getHistoryClientId()
    if (!historyClientId) continue
    if (seen.has(historyClientId)) {
      origin.dropHistoryClientId()
    } else {
      seen.add(historyClientId)
    }
  }
}

/**
 * Upload the given chunk to object storage.
 *
 * This is used by the create and update methods.
 */
async function uploadChunk(projectId: string, chunk: Chunk): Promise<string> {
  const backend = getBackend(projectId)
  const blobStore = new BlobStore(projectId)

  const historyStoreConcurrency = Settings.chunkStore.historyStoreConcurrency

  trimHistoryClientIds(chunk)

  const rawHistory = await chunk
    .getHistory()
    // FIXME: fix the BlobStore types (getBlob may resolve to undefined) instead of casting
    // getBlob may resolve to undefined for a missing blob, which callers treat like null
    .store(blobStore as CoreBlobStore, historyStoreConcurrency)
  const chunkId = await backend.insertPendingChunk(projectId, chunk)
  await historyStore.storeRaw(projectId, chunkId, rawHistory)
  return chunkId
}

/**
 * Extend the project's history by replacing the latest chunk with a new
 * chunk.
 */
export async function update(
  projectId: string,
  newChunk: Chunk,
  earliestChangeTimestamp?: Date
): Promise<void> {
  assert.projectId(projectId, 'bad projectId')
  assert.instance(newChunk, Chunk, 'bad newChunk')
  assert.maybe.date(earliestChangeTimestamp, 'bad timestamp')

  const backend = getBackend(projectId)
  const oldChunk = await backend.getChunkForVersion(
    projectId,
    newChunk.getStartVersion(),
    { preferNewer: true }
  )

  if (oldChunk.startVersion !== newChunk.getStartVersion()) {
    throw new ChunkVersionConflictError(
      'unexpected start version on chunk to be updated',
      {
        projectId,
        expectedVersion: newChunk.getStartVersion(),
        actualVersion: oldChunk.startVersion,
      }
    )
  }

  if (oldChunk.endVersion > newChunk.getEndVersion()) {
    throw new ChunkVersionConflictError(
      'chunk update would decrease chunk version',
      {
        projectId,
        currentVersion: oldChunk.endVersion,
        newVersion: newChunk.getEndVersion(),
      }
    )
  }

  const newChunkId = await uploadChunk(projectId, newChunk)

  const opts: ConfirmUpdateOptions = {}
  if (earliestChangeTimestamp != null) {
    opts.earliestChangeTimestamp = earliestChangeTimestamp
  }

  await backend.confirmUpdate(
    projectId,
    oldChunk.id,
    newChunk,
    newChunkId,
    opts
  )
}

/**
 * Find the chunk ID for a given version of a project.
 */
export async function getChunkIdForVersion(
  projectId: string,
  version: number
): Promise<string> {
  const backend = getBackend(projectId)
  const chunkRecord = await backend.getChunkForVersion(projectId, version)
  return chunkRecord.id
}

/**
 * Find the chunk metadata for a given version of a project.
 */
export async function getChunkMetadataForVersion(
  projectId: string,
  version: number
): Promise<ChunkRecord> {
  const backend = getBackend(projectId)
  const chunkRecord = await backend.getChunkForVersion(projectId, version)
  return chunkRecord
}

/**
 * Get all of a project's chunk ids
 */
export async function getProjectChunkIds(
  projectId: string
): Promise<ObjectId[] | number[]> {
  const backend = getBackend(projectId)
  const chunkIds = await backend.getProjectChunkIds(projectId)
  return chunkIds
}

/**
 * Get all of a projects chunks directly
 */
export async function getProjectChunks(
  projectId: string
): Promise<ChunkRecord[]> {
  const backend = getBackend(projectId)
  const chunkIds = await backend.getProjectChunks(projectId)
  return chunkIds
}

/**
 * Load the chunk for a given chunk record, including blob metadata.
 */
export async function loadByChunkRecord(
  projectId: string,
  chunkRecord: Pick<ChunkRecord, 'id' | 'endVersion'>
): Promise<{ chunk: Chunk; chunkBuffer: Buffer }> {
  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)
  const { raw: rawHistory, buffer: chunkBuffer } =
    await historyStore.loadRawWithBuffer(projectId, chunkRecord.id)
  const history = History.fromRaw(rawHistory)
  await lazyLoadHistoryFiles(history, batchBlobStore)
  return {
    chunk: new Chunk(history, chunkRecord.endVersion - history.countChanges()),
    chunkBuffer,
  }
}

/**
 * Asynchronously retrieves project chunks starting from a specific version.
 *
 * This generator function yields chunk records for a given project starting from the specified version (inclusive).
 * It continues to fetch and yield subsequent chunk records until the end version of the latest chunk metadata is reached.
 * If you want to fetch all the chunks *after* a version V, call this function with V+1.
 */
export async function* getProjectChunksFromVersion(
  projectId: string,
  version: number
): AsyncGenerator<ChunkRecord, void, undefined> {
  const backend = getBackend(projectId)
  const latestChunkMetadata = await getLatestChunkMetadata(projectId)
  if (!latestChunkMetadata || version > latestChunkMetadata.endVersion) {
    return
  }
  let chunkRecord = await backend.getChunkForVersion(projectId, version)
  while (chunkRecord != null) {
    yield chunkRecord
    if (chunkRecord.endVersion >= latestChunkMetadata.endVersion) {
      break
    } else {
      chunkRecord = await backend.getChunkForVersion(
        projectId,
        chunkRecord.endVersion + 1
      )
    }
  }
}

/**
 * Delete the given chunk from the database.
 *
 * This doesn't delete the chunk from object storage yet. The old chunks
 * collection will do that.
 */
export async function destroy(
  projectId: string,
  chunkId: string
): Promise<void> {
  const backend = getBackend(projectId)
  await backend.deleteChunk(projectId, chunkId)
}

/**
 * Delete all of a project's chunks from the database.
 */
export async function deleteProjectChunks(projectId: string): Promise<void> {
  const backend = getBackend(projectId)
  await backend.deleteProjectChunks(projectId)
}

/**
 * Delete a given number of old chunks from both the database
 * and from object storage.
 *
 * Resolves to the number of chunks deleted.
 */
export async function deleteOldChunks(
  options: {
    /** number of chunks to delete in each batch */
    batchSize?: number
    /** maximum number of batches to process */
    maxBatches?: number
    /** minimum age of chunks to delete */
    minAgeSecs?: number
    /** maximum time to spend deleting chunks */
    timeout?: number
  } = {}
): Promise<number> {
  const batchSize = options.batchSize ?? DEFAULT_DELETE_BATCH_SIZE
  const maxBatches = options.maxBatches ?? Number.MAX_SAFE_INTEGER
  const minAgeSecs = options.minAgeSecs ?? DEFAULT_DELETE_MIN_AGE_SECS
  const timeout = options.timeout ?? DEFAULT_DELETE_TIMEOUT_SECS
  assert.greater(batchSize, 0)
  assert.greater(timeout, 0)
  assert.greater(maxBatches, 0)
  assert.greaterOrEqual(minAgeSecs, 0)

  const timeoutAfter = Date.now() + timeout * 1000
  let deletedChunksTotal = 0
  for (const backend of [postgresBackend, mongoBackend]) {
    for (let i = 0; i < maxBatches; i++) {
      if (Date.now() > timeoutAfter) {
        break
      }
      const deletedChunks = await deleteOldChunksBatch(
        backend,
        batchSize,
        minAgeSecs
      )
      deletedChunksTotal += deletedChunks.length
      if (deletedChunks.length !== batchSize) {
        // Last batch was incomplete. There probably are no old chunks left
        break
      }
    }
  }
  return deletedChunksTotal
}

async function deleteOldChunksBatch(
  backend: Backend,
  count: number,
  minAgeSecs: number
): Promise<OldChunk[]> {
  assert.greater(count, 0, 'bad count')
  assert.greaterOrEqual(minAgeSecs, 0, 'bad minAgeSecs')

  const oldChunks = await backend.getOldChunksBatch(count, minAgeSecs)
  if (oldChunks.length === 0) {
    return []
  }
  await historyStore.deleteChunks(oldChunks)
  await backend.deleteOldChunks(oldChunks.map(chunk => chunk.chunkId))
  return oldChunks
}

/**
 * Returns the appropriate backend for the given project id
 *
 * Numeric ids use the Postgres backend.
 * Strings of 24 characters use the Mongo backend.
 */
export function getBackend(projectId: string): Backend {
  if (assert.POSTGRES_ID_REGEXP.test(projectId)) {
    return postgresBackend
  } else if (assert.MONGO_ID_REGEXP.test(projectId)) {
    return mongoBackend
  } else {
    throw new OError('bad project id', { projectId })
  }
}

/**
 * Gets non-persisted changes that could extend a chunk
 */
async function getChunkExtension(
  projectId: string,
  chunkEndVersion: number
): Promise<Change[]> {
  try {
    const changes = await redisBackend.getNonPersistedChanges(
      projectId,
      chunkEndVersion
    )
    return changes
  } catch (err) {
    if (err instanceof VersionOutOfBoundsError) {
      // If we can't extend the chunk, simply return an empty list
      return []
    } else {
      throw err
    }
  }
}

export class AlreadyInitialized extends OError {
  constructor(projectId: string) {
    super('Project is already initialized', { projectId })
  }
}

export { ChunkVersionConflictError }
