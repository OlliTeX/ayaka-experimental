import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import OError from '@overleaf/o-error'
import assert from './assert.ts'
import * as chunkStore from './chunk_store/index.ts'
import { BlobStore } from './blob_store/index.ts'
import BatchBlobStore from './batch_blob_store.ts'
import persistChanges from './persist_changes.ts'
import resyncProject from './resync_project.ts'
import * as redisBackend from './chunk_store/redis.ts'
import { isNotifiableProject, ownerHasDropbox } from './chunk_store/mongo.ts'
import {
  notifyProjectModified,
  notifyTrackedChangeActions,
  splitTrackedChangeActions,
} from './web_api.ts'
import type { ProjectModifiedBookmark } from './web_api.ts'
import {
  TrackedChangeCollector,
  type WebTrackedChangeAction,
} from './tracked_change_events.ts'
import { EDITOR_ORIGIN_KIND } from '@overleaf/editor-core'
import type { Chunk } from '@overleaf/editor-core'
import type { PersistChangesLimits } from './persist_changes.ts'

export type PersistBufferResult = {
  numberOfChangesPersisted: number
  originalEndVersion: number
  currentChunk: Chunk
  resyncNeeded: boolean
}

const PERSIST_BATCH_SIZE = 50

/**
 * Persist the changes from Redis buffer to the main storage
 *
 * Algorithm Outline:
 * 1. Get the latest chunk's endVersion from the database
 * 2. Get non-persisted changes from Redis that are after this endVersion.
 * 3. If no such changes, exit.
 * 4. Load file blobs for these Redis changes.
 * 5. Run the persistChanges() algorithm to store these changes into a new chunk(s) in GCS.
 *    - This must not decrease the endVersion. If changes were processed, it must advance.
 * 6. Set the new persisted version (endVersion of the latest persisted chunk) in Redis.
 *
 * @throws {Error | OError} If a critical error occurs during persistence.
 */
async function persistBuffer(
  projectId: string,
  limits: PersistChangesLimits
): Promise<PersistBufferResult> {
  assert.projectId(projectId)
  logger.debug({ projectId }, 'starting persistBuffer operation')

  // 1. Get the latest chunk's endVersion from GCS/main store
  let endVersion
  const latestChunkMetadata = await chunkStore.getLatestChunkMetadata(projectId)

  if (latestChunkMetadata) {
    endVersion = latestChunkMetadata.endVersion
  } else {
    endVersion = 0 // No chunks found, start from version 0
    logger.debug({ projectId }, 'no existing chunks found in main storage')
  }
  const originalEndVersion = endVersion

  logger.debug({ projectId, endVersion }, 'got latest persisted chunk')

  // Process changes in batches
  let numberOfChangesPersisted = 0
  let currentChunk: Chunk | null = null
  let resyncNeeded = false
  let resyncChangesWerePersisted = false
  let earliestEditorChangeTime: number | null = null
  let editorMongoProjectId: string | null = null
  const getMongoProjectId = notifiableMongoProjectIdResolver(
    () => editorMongoProjectId
  )
  try {
    while (true) {
      // 2. Get non-persisted changes from Redis
      const {
        changes: changesToPersist,
        lastQueuedTime,
        mongoProjectId,
      } = await redisBackend.getNonPersistedChangesWithLastQueuedTime(
        projectId,
        endVersion,
        { maxChanges: PERSIST_BATCH_SIZE }
      )
      editorMongoProjectId ??= mongoProjectId

      if (changesToPersist.length === 0) {
        break
      }

      logger.debug(
        {
          projectId,
          endVersion,
          count: changesToPersist.length,
        },
        'found changes in Redis to persist'
      )

      // 4. Load file blobs for these Redis changes. Errors will propagate.
      const blobStore = new BlobStore(projectId)
      const batchBlobStore = new BatchBlobStore(blobStore)

      const blobHashes = new Set<string>()
      for (const change of changesToPersist) {
        change.findBlobHashes(blobHashes)
      }
      if (blobHashes.size > 0) {
        await batchBlobStore.preload(Array.from(blobHashes))
      }
      for (const change of changesToPersist) {
        await change.loadFiles('lazy', blobStore)
      }

      // Update the project record first: once the changes are in the chunk store, a retry would not see them again.
      // Change timestamps are client-provided and may lie in the past, so use the time we queued them.
      await chunkStore
        .getBackend(projectId)
        .markProjectAsUpdated(
          projectId,
          lastQueuedTime ? new Date(lastQueuedTime) : new Date(),
          changesToPersist[changesToPersist.length - 1].getV2Authors()[0] ??
            null
        )

      // 5. Run the persistChanges() algorithm. Errors will propagate.
      logger.debug(
        {
          projectId,
          endVersion,
          changeCount: changesToPersist.length,
        },
        'calling persistChanges'
      )

      const trackedChangeCollector = new TrackedChangeCollector()
      const persistResult = await persistChanges(
        projectId,
        changesToPersist,
        limits,
        endVersion,
        { trackedChangeCollector }
      )

      if (!persistResult || !persistResult.currentChunk) {
        metrics.inc('persist_buffer', 1, { status: 'no-chunk-error' })
        throw new OError(
          'persistChanges did not produce a new chunk for non-empty changes',
          {
            projectId,
            endVersion,
            changeCount: changesToPersist.length,
          }
        )
      }

      currentChunk = persistResult.currentChunk
      const newEndVersion = currentChunk.getEndVersion()

      if (newEndVersion <= endVersion) {
        metrics.inc('persist_buffer', 1, { status: 'chunk-version-mismatch' })
        throw new OError(
          'persisted chunk endVersion must be greater than current persisted chunk end version for non-empty changes',
          {
            projectId,
            newEndVersion,
            endVersion,
            changeCount: changesToPersist.length,
          }
        )
      }

      logger.debug(
        {
          projectId,
          oldVersion: endVersion,
          newVersion: newEndVersion,
        },
        'successfully persisted changes from Redis to main storage'
      )

      // Before the Redis update: a retry starts after the committed chunk, so it would not report this batch.
      for (let i = 0; i < persistResult.numberOfChangesPersisted; i++) {
        const change = changesToPersist[i]
        if (change.getOrigin()?.getKind() !== EDITOR_ORIGIN_KIND) {
          continue
        }
        const changeTime = change.getTimestamp().getTime()
        if (
          earliestEditorChangeTime == null ||
          changeTime < earliestEditorChangeTime
        ) {
          earliestEditorChangeTime = changeTime
        }
      }

      endVersion = newEndVersion

      const trackedChangeActions = trackedChangeCollector.getActions()
      if (trackedChangeActions.length > 0) {
        await reportTrackedChangeActions(
          projectId,
          getMongoProjectId,
          trackedChangeActions
        )
      }

      // 6. Set the persisted version in Redis. Errors will propagate.
      const status = await redisBackend.setPersistedVersion(
        projectId,
        newEndVersion
      )

      if (status !== 'ok') {
        metrics.inc('persist_buffer', 1, {
          status: 'error-on-persisted-version',
        })
        throw new OError('failed to update persisted version in Redis', {
          projectId,
          newEndVersion,
          status,
        })
      }

      logger.debug(
        { projectId, newEndVersion },
        'updated persisted version in Redis'
      )

      numberOfChangesPersisted += persistResult.numberOfChangesPersisted

      // Check if a resync might be needed
      if (persistResult.resyncNeeded) {
        resyncNeeded = true
      }

      if (
        changesToPersist.some(
          change => change.getOrigin()?.getKind() === 'history-resync'
        )
      ) {
        resyncChangesWerePersisted = true
      }

      if (persistResult.numberOfChangesPersisted < PERSIST_BATCH_SIZE) {
        // We reached the end of available changes
        break
      }
    }
  } finally {
    if (earliestEditorChangeTime != null) {
      await reportProjectModified(
        projectId,
        editorMongoProjectId,
        getMongoProjectId,
        {
          timestamp: earliestEditorChangeTime,
          fromVersion: originalEndVersion,
          toVersion: endVersion,
        }
      )
    }
  }

  if (numberOfChangesPersisted === 0) {
    logger.debug(
      { projectId, endVersion },
      'no new changes in Redis buffer to persist'
    )
    metrics.inc('persist_buffer', 1, { status: 'no_changes' })
    // No changes to persist, update the persisted version in Redis
    // to match the current endVersion.  This shouldn't be needed
    // unless a worker failed to update the persisted version.
    await redisBackend.setPersistedVersion(projectId, endVersion)
  } else {
    logger.debug(
      { projectId, finalPersistedVersion: endVersion },
      'persistBuffer operation completed successfully'
    )
    metrics.inc('persist_buffer', 1, { status: 'persisted' })
  }

  if (limits.autoResync && resyncNeeded) {
    if (resyncChangesWerePersisted) {
      // To avoid an infinite loop, do not resync if the current batch of
      // changes contains a history resync.
      logger.warn(
        { projectId },
        'content hash validation failed while persisting a history resync, skipping additional resync'
      )
    } else {
      const backend = chunkStore.getBackend(projectId)
      const mongoProjectId =
        await backend.resolveHistoryIdToMongoProjectId(projectId)
      await resyncProject(mongoProjectId)
    }
  }

  if (currentChunk == null) {
    const { chunk } = await chunkStore.loadByChunkRecord(
      projectId,
      latestChunkMetadata
    )
    currentChunk = chunk
  }

  return {
    numberOfChangesPersisted,
    originalEndVersion,
    currentChunk,
    resyncNeeded,
  }
}

async function isNotifiableProjectCached(
  mongoProjectId: string
): Promise<boolean> {
  const cached = await redisBackend.getCachedNotifiableProject(mongoProjectId)
  if (cached != null) {
    return cached
  }
  const notifiable = await isNotifiableProject(mongoProjectId)
  await redisBackend.cacheNotifiableProject(mongoProjectId, notifiable)
  return notifiable
}

async function ownerHasDropboxCached(mongoProjectId: string): Promise<boolean> {
  const cached = await redisBackend.getCachedOwnerHasDropbox(mongoProjectId)
  if (cached != null) {
    return cached
  }
  const hasDropbox = await ownerHasDropbox(mongoProjectId)
  await redisBackend.cacheOwnerHasDropbox(mongoProjectId, hasDropbox)
  return hasDropbox
}

function notifiableMongoProjectIdResolver(
  getEditorMongoProjectId: () => string | null
): () => Promise<string | null> {
  let notifiable: Promise<boolean> | null = null
  return async () => {
    const mongoProjectId = getEditorMongoProjectId()
    if (mongoProjectId == null) {
      return null
    }
    notifiable ??= isNotifiableProjectCached(mongoProjectId)
    return (await notifiable) ? mongoProjectId : null
  }
}

async function reportTrackedChangeActions(
  historyId: string,
  getMongoProjectId: () => Promise<string | null>,
  actions: WebTrackedChangeAction[]
): Promise<void> {
  for (const requestActions of splitTrackedChangeActions(actions)) {
    try {
      const projectId = await getMongoProjectId()
      if (projectId == null) {
        metrics.inc('tracked_change_actions', 1, { status: 'skipped' })
        return
      }
      await notifyTrackedChangeActions(projectId, requestActions)
      metrics.inc('tracked_change_actions', 1, { status: 'reported' })
    } catch (err) {
      metrics.inc('tracked_change_actions', 1, { status: 'error' })
      logger.warn(
        { err, historyId },
        'failed to report tracked change actions to web'
      )
    }
  }
}

async function reportProjectModified(
  historyId: string,
  editorMongoProjectId: string | null,
  getNotifiableMongoProjectId: () => Promise<string | null>,
  bookmark: ProjectModifiedBookmark
): Promise<void> {
  try {
    if (editorMongoProjectId == null) {
      metrics.inc('project_modified_bookmark', 1, { status: 'skipped' })
      return
    }
    const notify = (await getNotifiableMongoProjectId()) != null
    // web also pushes the edits to Dropbox from this callback
    if (!notify && !(await ownerHasDropboxCached(editorMongoProjectId))) {
      metrics.inc('project_modified_bookmark', 1, { status: 'skipped' })
      return
    }
    await notifyProjectModified(editorMongoProjectId, bookmark, { notify })
    metrics.inc('project_modified_bookmark', 1, { status: 'reported' })
  } catch (err) {
    metrics.inc('project_modified_bookmark', 1, { status: 'error' })
    logger.warn(
      { err, historyId, ...bookmark },
      'failed to report project modification to web'
    )
  }
}

export default persistBuffer
