import metrics from '@overleaf/metrics'
import * as redisBackend from './chunk_store/redis.ts'
import logger from '@overleaf/logger'
import queueChanges from './queue_changes.ts'
import persistChanges from './persist_changes.ts'
import persistBuffer from './persist_buffer.ts'
import type { Change } from '@overleaf/editor-core'
import type {
  PersistChangesLimits,
  PersistChangesResult,
} from './persist_changes.ts'

export type CommitChangesOptions = {
  /** The history buffer level to use for processing changes. */
  historyBufferLevel?: number
  /** If true, forces the buffer to be persisted before any operation. */
  forcePersistBuffer?: boolean
}

/**
 * Handle incoming changes by processing them according to the specified options.
 */

async function commitChanges(
  projectId: string,
  changes: Change[],
  limits: PersistChangesLimits,
  endVersion: number,
  options: CommitChangesOptions = {}
): Promise<PersistChangesResult | Record<string, never> | null> {
  const { historyBufferLevel, forcePersistBuffer } = options

  // Force the buffer to be persisted if specified.
  if (forcePersistBuffer) {
    try {
      const status = await redisBackend.expireProject(projectId) // clear the project from Redis if it is persisted, returns 'not-persisted' if it was not persisted
      if (status === 'not-persisted') {
        await persistBuffer(projectId, limits)
        await redisBackend.expireProject(projectId) // clear the project from Redis after persisting
        metrics.inc('persist_buffer_force', 1, { status: 'persisted' })
      }
    } catch (err) {
      metrics.inc('persist_buffer_force', 1, { status: 'error' })
      logger.error(
        { err, projectId },
        'failed to persist buffer before committing changes'
      )
    }
  }

  metrics.inc('commit_changes', 1, {
    history_buffer_level: historyBufferLevel || 0,
  })

  // Now handle the changes based on the configured history buffer level.
  switch (historyBufferLevel) {
    case 4: // Queue changes and only persist them in the background
      await queueChanges(projectId, changes, endVersion)
      return {}
    case 3: // Queue changes and immediately persist with persistBuffer
      await queueChanges(projectId, changes, endVersion)
      return await persistBuffer(projectId, limits)
    case 2: // Equivalent to queueChangesInRedis:true
      await queueChangesFake(projectId, changes, endVersion)
      return await persistChanges(projectId, changes, limits, endVersion)
    case 1: // Queue changes with fake persist only for projects in redis already
      await queueChangesFakeOnlyIfExists(projectId, changes, endVersion)
      return await persistChanges(projectId, changes, limits, endVersion)
    case 0: // Persist changes directly to the chunk store
      return await persistChanges(projectId, changes, limits, endVersion)
    default:
      throw new Error(`Invalid history buffer level: ${historyBufferLevel}`)
  }
}

/**
 * Queues a set of changes in redis as if they had been persisted, ignoring any errors.
 * options.onlyIfExists: if true, only queue changes if the project already exists in Redis.
 */

async function queueChangesFake(
  projectId: string,
  changes: Change[],
  endVersion: number,
  options: { onlyIfExists?: boolean } = {}
): Promise<void> {
  try {
    await queueChanges(projectId, changes, endVersion)
    await fakePersistRedisChanges(projectId, changes, endVersion)
  } catch (err) {
    logger.error({ err }, 'Chunk buffer verification failed')
  }
}

/**
 * Queues changes in Redis, simulating persistence, but only if the project already exists.
 * endVersion is the expected version of the project before these changes are applied.
 */

async function queueChangesFakeOnlyIfExists(
  projectId: string,
  changes: Change[],
  endVersion: number
): Promise<void> {
  await queueChangesFake(projectId, changes, endVersion, {
    onlyIfExists: true,
  })
}

/**
 * Simulates the persistence of changes by verifying a given set of changes against
 * what is currently stored as non-persisted in Redis, and then updates the
 * persisted version number in Redis.
 *
 * changesToPersist are verified against the changes currently in Redis;
 * baseVersion is the version from which the new persisted version is calculated.
 */
async function fakePersistRedisChanges(
  projectId: string,
  changesToPersist: Change[],
  baseVersion: number
): Promise<void> {
  const nonPersistedChanges = await redisBackend.getNonPersistedChanges(
    projectId,
    baseVersion
  )

  if (
    serializeChanges(nonPersistedChanges) === serializeChanges(changesToPersist)
  ) {
    metrics.inc('persist_redis_changes_verification', 1, { status: 'match' })
  } else {
    logger.warn({ projectId }, 'mismatch of non-persisted changes from Redis')
    metrics.inc('persist_redis_changes_verification', 1, {
      status: 'mismatch',
    })
  }

  const persistedVersion = baseVersion + nonPersistedChanges.length
  await redisBackend.setPersistedVersion(projectId, persistedVersion)
}

function serializeChanges(changes: Change[]): string {
  return JSON.stringify(changes.map(change => change.toRaw()))
}

export default commitChanges
