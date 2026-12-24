import _ from 'lodash'
import logger from '@overleaf/logger'
import * as core from '@overleaf/editor-core'
const Chunk = core.Chunk
const History = core.History

export type PersistChangesLimits = {
  changeBucketMinutes?: number
  maxChanges?: number
  maxChangeBytes?: number
  maxChunkChanges?: number
  maxChunkChangeBytes?: number
  /** warn if total time for changes in a chunk takes longer than this */
  maxChunkChangeTime?: number
  minChangeTimestamp?: Date | number
  maxChangeTimestamp?: Date | number
  autoResync?: boolean
}

export type PersistChangesResult = {
  numberOfChangesPersisted: number
  originalEndVersion: number
  currentChunk: core.Chunk
  resyncNeeded: boolean
}

export type PersistChangesOptions = {
  trackedChangeCollector?: TrackedChangeCollector
}

import assert from './assert.ts'
import * as chunkStore from './chunk_store/index.ts'
import { BlobStore } from './blob_store/index.ts'
import { InvalidChangeError } from './errors.ts'
import { getContentHash } from './content_hash.ts'
import { TrackedChangeCollector } from './tracked_change_events.ts'

function countChangeBytes(change: core.Change): number {
  // Note: This is not quite accurate, because the raw change may contain raw
  // file info (or conceivably even content) that will not be included in the
  // actual stored object.
  return Buffer.byteLength(JSON.stringify(change.toRaw()))
}

function totalChangeBytes(changes: core.Change[]): number {
  return changes.length ? _(changes).map(countChangeBytes).sum() : 0
}

// provide a simple timer function
class Timer {
  t0: [number, number]

  constructor() {
    this.t0 = process.hrtime()
  }

  elapsed(): number {
    const dt = process.hrtime(this.t0)
    const timeInMilliseconds = (dt[0] + dt[1] * 1e-9) * 1e3
    return timeInMilliseconds
  }
}

/**
 * Break the given set of changes into zero or more Chunks according to the
 * provided limits and store them.
 *
 * Some other possible improvements:
 * 1. This does a lot more JSON serialization than it has to. We may know the
 *    JSON for the changes before we call this function, so we could in that
 *    case get the byte size of each change without doing any work. Even if we
 *    don't know it initially, we could save some computation by caching this
 *    info rather than recomputing it many times. TBD whether it is worthwhile.
 * 2. We don't necessarily have to fetch the latest chunk in order to determine
 *    that it is full. We could store this in the chunk metadata record. It may
 *    be worth distinguishing between a Chunk and its metadata record. The
 *    endVersion may be better suited to the metadata record.
 *
 * Resolves to null when no changes needed persisting yet.
 */
async function persistChanges(
  projectId: string,
  allChanges: core.Change[],
  limits: PersistChangesLimits | null | undefined,
  clientEndVersion: number,
  options: PersistChangesOptions = {}
): Promise<PersistChangesResult | null> {
  assert.projectId(projectId)
  assert.array(allChanges)
  assert.maybe.object(limits)
  assert.integer(clientEndVersion)

  const blobStore = new BlobStore(projectId)
  const { trackedChangeCollector } = options

  const earliestChangeTimestamp =
    allChanges.length > 0 ? allChanges[0].getTimestamp() : undefined

  let currentChunk!: core.Chunk

  /**
   * currentSnapshot tracks the latest change that we're applying; we use it to
   * check that the changes we are persisting are valid.
   */
  let currentSnapshot!: core.Snapshot

  let originalEndVersion!: number
  let changesToPersist!: core.Change[]
  let resyncNeeded = false

  const effectiveLimits: Required<
    Pick<
      PersistChangesLimits,
      | 'changeBucketMinutes'
      | 'maxChanges'
      | 'maxChangeBytes'
      | 'maxChunkChanges'
      | 'maxChunkChangeBytes'
      | 'maxChunkChangeTime'
    >
  > &
    PersistChangesLimits = _.defaults(limits || {}, {
    changeBucketMinutes: 60,
    maxChanges: 2500,
    maxChangeBytes: 5 * 1024 * 1024,
    maxChunkChanges: 2000,
    maxChunkChangeBytes: 5 * 1024 * 1024,
    maxChunkChangeTime: 5000, // warn if total time for changes in a chunk takes longer than this
  })

  function checkElapsedTime(timer: Timer) {
    const timeTaken = timer.elapsed()
    if (timeTaken > effectiveLimits.maxChunkChangeTime) {
      console.log('warning: slow chunk', projectId, timeTaken)
    }
  }

  /**
   * Add changes to a chunk until the chunk is full
   *
   * The chunk is full if it reaches a certain number of changes or a certain
   * size in bytes
   */
  async function fillChunk(
    chunk: core.Chunk,
    changes: core.Change[]
  ): Promise<boolean> {
    let totalBytes = totalChangeBytes(chunk.getChanges())
    let changesPushed = false
    while (changes.length > 0) {
      if (chunk.getChanges().length >= effectiveLimits.maxChunkChanges) {
        break
      }

      const change = changes[0]
      const changeBytes = countChangeBytes(change)

      if (
        chunk.getChanges().length > 0 &&
        totalBytes + changeBytes > effectiveLimits.maxChunkChangeBytes
      ) {
        break
      }

      // Before applying: classification needs the ranges the change resolves.
      await trackedChangeCollector?.collectFromChange(
        change,
        currentSnapshot,
        blobStore
      )

      for (const operation of change.iterativelyApplyTo(currentSnapshot, {
        strict: true,
      })) {
        await validateContentHash(operation)
      }

      chunk.pushChanges([change])
      changes.shift()
      totalBytes += changeBytes
      changesPushed = true
    }
    return changesPushed
  }

  /**
   * Check that the operation is valid and can be incorporated to the history.
   *
   * For now, this checks content hashes when they are provided.
   */
  async function validateContentHash(operation: core.Operation) {
    if (operation instanceof core.EditFileOperation) {
      const editOperation = operation.getOperation()
      if (
        editOperation instanceof core.TextOperation &&
        editOperation.contentHash != null
      ) {
        const path = operation.getPathname()
        const file = currentSnapshot.getFile(path)
        if (file == null) {
          throw new InvalidChangeError('file not found for hash validation', {
            projectId,
            path,
          })
        }
        await file.load('eager', blobStore)
        const content = file.getContent({ filterTrackedDeletes: true })
        const expectedHash = editOperation.contentHash
        const actualHash = content != null ? getContentHash(content) : null
        logger.debug({ expectedHash, actualHash }, 'validating content hash')
        if (actualHash !== expectedHash) {
          // only log a warning on the first mismatch in each persistChanges call
          if (!resyncNeeded) {
            logger.warn(
              { projectId, path, expectedHash, actualHash },
              'content hash mismatch'
            )
          }
          resyncNeeded = true
        }

        // Remove the content hash from the change before storing it in the chunk.
        // It was only useful for validation.
        editOperation.contentHash = null
      }
    }
  }

  async function loadLatestChunk() {
    const latestChunk = await chunkStore.loadLatest(projectId, {
      persistedOnly: true,
    })

    currentChunk = latestChunk
    originalEndVersion = latestChunk.getEndVersion()
    if (originalEndVersion !== clientEndVersion) {
      throw new Chunk.ConflictingEndVersion(
        clientEndVersion,
        originalEndVersion
      )
    }

    currentSnapshot = latestChunk.getSnapshot().clone()
    currentSnapshot.applyAll(currentChunk.getChanges())
  }

  async function extendLastChunkIfPossible() {
    const timer = new Timer()
    const changesPushed = await fillChunk(currentChunk, changesToPersist)
    if (!changesPushed) {
      return
    }

    checkElapsedTime(timer)

    await chunkStore.update(projectId, currentChunk, earliestChangeTimestamp)
  }

  async function createNewChunksAsNeeded() {
    while (changesToPersist.length > 0) {
      const endVersion = currentChunk.getEndVersion()
      const history = new History(currentSnapshot.clone(), [])
      const chunk = new Chunk(history, endVersion)
      const timer = new Timer()

      const changesPushed = await fillChunk(chunk, changesToPersist)
      if (changesPushed) {
        checkElapsedTime(timer)
        currentChunk = chunk
        await chunkStore.create(projectId, chunk, earliestChangeTimestamp)
      } else {
        throw new Error('failed to fill empty chunk')
      }
    }
  }

  function isOlderThanMinChangeTimestamp(change: core.Change) {
    return (
      change.getTimestamp().getTime() <
      Number(effectiveLimits.minChangeTimestamp)
    )
  }

  function isOlderThanMaxChangeTimestamp(change: core.Change) {
    return (
      change.getTimestamp().getTime() <
      Number(effectiveLimits.maxChangeTimestamp)
    )
  }

  const oldChanges = _.filter(allChanges, isOlderThanMinChangeTimestamp)
  const anyTooOld = _.some(oldChanges, isOlderThanMaxChangeTimestamp)
  const tooManyChanges = oldChanges.length > effectiveLimits.maxChanges
  const tooManyBytes =
    totalChangeBytes(oldChanges) > effectiveLimits.maxChangeBytes

  if (anyTooOld || tooManyChanges || tooManyBytes) {
    changesToPersist = oldChanges
    const numberOfChangesToPersist = oldChanges.length

    await loadLatestChunk()
    await extendLastChunkIfPossible()
    await createNewChunksAsNeeded()

    return {
      numberOfChangesPersisted: numberOfChangesToPersist,
      originalEndVersion,
      currentChunk,
      resyncNeeded,
    }
  } else {
    return null
  }
}

export default persistChanges
