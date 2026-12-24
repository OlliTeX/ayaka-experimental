import metrics from '@overleaf/metrics'

import OError from '@overleaf/o-error'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { Change, Snapshot } from '@overleaf/editor-core'
import type { RawChange, RawSnapshot } from '@overleaf/editor-core/lib/types'
import * as redis from '../redis.ts'
const rclient = redis.rclientHistory

import {
  BaseVersionConflictError,
  JobNotFoundError,
  JobNotReadyError,
  VersionOutOfBoundsError,
} from './errors.ts'

export const MAX_PERSISTED_CHANGES = 100 // Maximum number of persisted changes to keep in the buffer for clients that need to catch up.
export const PROJECT_TTL_MS = 3600 * 1000 // Amount of time a project can stay inactive before it gets expired
export const MAX_PERSIST_DELAY_MS = 300 * 1000 // Maximum amount of time before a change is persisted
export const RETRY_DELAY_MS = 120 * 1000 // Time before a claimed job is considered stale and a worker can retry it.

type ProjectKeyArgs = { projectId: string }

export type ProjectState = {
  headSnapshot: RawSnapshot | null
  headVersion: number | null
  persistedVersion: number | null
  expireTime: number | null
  persistTime: number | null
  changes: RawChange[] | null
  lastQueuedTime: number | null
}

export type ChangesSinceVersionResult =
  | { status: 'ok'; changes: Change[] }
  | { status: 'not_found' | 'out_of_bounds'; changes?: undefined }

export const keySchema = {
  head({ projectId }: ProjectKeyArgs): string {
    return `head:{${projectId}}`
  },
  headVersion({ projectId }: ProjectKeyArgs): string {
    return `head-version:{${projectId}}`
  },
  persistedVersion({ projectId }: ProjectKeyArgs): string {
    return `persisted-version:{${projectId}}`
  },
  expireTime({ projectId }: ProjectKeyArgs): string {
    return `expire-time:{${projectId}}`
  },
  persistTime({ projectId }: ProjectKeyArgs): string {
    return `persist-time:{${projectId}}`
  },
  lastQueuedTime({ projectId }: ProjectKeyArgs): string {
    return `last-queued-time:{${projectId}}`
  },
  mongoProjectId({ projectId }: ProjectKeyArgs): string {
    return `mongo-project-id:{${projectId}}`
  },
  changes({ projectId }: ProjectKeyArgs): string {
    return `changes:{${projectId}}`
  },
}

const NOTIFIABLE_PROJECT_TTL_S = 3600

function notifiableProjectKey(mongoProjectId: string): string {
  return `notifiable-project:{${mongoProjectId}}`
}

function ownerHasDropboxKey(mongoProjectId: string): string {
  return `owner-has-dropbox:{${mongoProjectId}}`
}

async function getCachedFlag(key: string): Promise<boolean | null> {
  const cached = await rclient.get(key)
  if (cached == null) {
    return null
  }
  return cached === '1'
}

async function cacheFlag(key: string, value: boolean): Promise<void> {
  const ttl =
    NOTIFIABLE_PROJECT_TTL_S +
    Math.floor(Math.random() * NOTIFIABLE_PROJECT_TTL_S)
  await rclient.set(key, value ? '1' : '0', 'EX', ttl)
}

export async function getCachedNotifiableProject(
  mongoProjectId: string
): Promise<boolean | null> {
  return await getCachedFlag(notifiableProjectKey(mongoProjectId))
}

export async function cacheNotifiableProject(
  mongoProjectId: string,
  notifiable: boolean
): Promise<void> {
  await cacheFlag(notifiableProjectKey(mongoProjectId), notifiable)
}

export async function getCachedOwnerHasDropbox(
  mongoProjectId: string
): Promise<boolean | null> {
  return await getCachedFlag(ownerHasDropboxKey(mongoProjectId))
}

export async function cacheOwnerHasDropbox(
  mongoProjectId: string,
  hasDropbox: boolean
): Promise<void> {
  await cacheFlag(ownerHasDropboxKey(mongoProjectId), hasDropbox)
}

export async function clearCachedOwnerHasDropbox(
  mongoProjectIds: string[]
): Promise<void> {
  // The keys hash to different cluster slots, so they cannot share one DEL.
  await promiseMapWithLimit(10, mongoProjectIds, mongoProjectId =>
    rclient.del(ownerHasDropboxKey(mongoProjectId))
  )
}

rclient.defineCommand('get_head_snapshot', {
  numberOfKeys: 2,
  lua: `
      local headSnapshotKey = KEYS[1]
      local headVersionKey = KEYS[2]

      -- Check if the head version exists. If not, consider it a cache miss.
      local version = redis.call('GET', headVersionKey)
      if not version then
        return nil
      end

      -- Retrieve the snapshot value
      local snapshot = redis.call('GET', headSnapshotKey)
      return {snapshot, version}
    `,
})

/**
 * Retrieves the head snapshot from Redis storage
 * Resolves to null on a cache miss; throws if Redis operations fail.
 */
export async function getHeadSnapshot(
  projectId: string
): Promise<{ version: number; snapshot: Snapshot } | null> {
  try {
    // FIXME: parse the get_head_snapshot result and the snapshot JSON with zod; both are untyped
    const result = await rclient.get_head_snapshot(
      keySchema.head({ projectId }),
      keySchema.headVersion({ projectId })
    )
    if (!result) {
      metrics.inc('chunk_store.redis.get_head_snapshot', 1, {
        status: 'cache-miss',
      })
      return null // cache-miss
    }
    const snapshot = Snapshot.fromRaw(JSON.parse(result[0]))
    const version = parseInt(result[1], 10)
    metrics.inc('chunk_store.redis.get_head_snapshot', 1, {
      status: 'success',
    })
    return { version, snapshot }
  } catch (err) {
    metrics.inc('chunk_store.redis.get_head_snapshot', 1, { status: 'error' })
    throw err
  }
}

/**
 * Get the head version from the redis buffer without fetching the snapshot.
 * Returns null if the project has nothing buffered.
 */
export async function getHeadVersion(
  projectId: string
): Promise<number | null> {
  const raw = await rclient.get(keySchema.headVersion({ projectId }))
  if (raw == null) {
    metrics.inc('chunk_store.redis.get_head_version', 1, {
      status: 'cache-miss',
    })
    return null
  }
  metrics.inc('chunk_store.redis.get_head_version', 1, { status: 'success' })
  return parseInt(raw, 10)
}

export type QueueChangesOptions = {
  /** Timestamp (ms since epoch) when the oldest change in the buffer should be persisted. */
  persistTime?: number
  /** Timestamp (ms since epoch) when the project buffer should expire if inactive. */
  expireTime?: number
  /** Timestamp (ms since epoch) when the changes were queued. */
  queuedTime?: number
  /** If true, only queue changes if the project already exists in Redis, otherwise ignore. */
  onlyIfExists?: boolean
  /** The mongo id of a project whose editors write to history directly. */
  mongoProjectId?: string
}

rclient.defineCommand('queue_changes', {
  numberOfKeys: 7,
  lua: `
  local headSnapshotKey = KEYS[1]
  local headVersionKey = KEYS[2]
  local changesKey = KEYS[3]
  local expireTimeKey = KEYS[4]
  local persistTimeKey = KEYS[5]
  local lastQueuedTimeKey = KEYS[6]
  local mongoProjectIdKey = KEYS[7]

  local baseVersion = tonumber(ARGV[1])
  local head = ARGV[2]
  local persistTime = tonumber(ARGV[3])
  local expireTime = tonumber(ARGV[4])
  local onlyIfExists = ARGV[5]
  local queuedTime = tonumber(ARGV[6])
  local mongoProjectId = ARGV[7]
  local changesIndex = 8 -- Changes start here

  local headVersion = tonumber(redis.call('GET', headVersionKey))

  -- Check if updates should only be queued if the project already exists (used for gradual rollouts)
  if not headVersion and onlyIfExists == 'true' then
    return 'ignore'
  end

  -- Check that the supplied baseVersion matches the head version
  -- If headVersion is nil, it means the project does not exist yet and will be created.
  if headVersion and headVersion ~= baseVersion then
    return 'conflict'
  end

  -- Check if there are any changes to queue
  if #ARGV < changesIndex then
    return 'no_changes_provided'
  end

  -- Store the changes
  -- RPUSH changesKey change1 change2 ...
  redis.call('RPUSH', changesKey, unpack(ARGV, changesIndex, #ARGV))

  -- Update head snapshot only if changes were successfully pushed
  redis.call('SET', headSnapshotKey, head)

  -- Update the head version
  local numChanges = #ARGV - changesIndex + 1
  local newHeadVersion = baseVersion + numChanges
  redis.call('SET', headVersionKey, newHeadVersion)

  -- Update the persist time if the new time is sooner
  local currentPersistTime = tonumber(redis.call('GET', persistTimeKey))
  if not currentPersistTime or persistTime < currentPersistTime then
    redis.call('SET', persistTimeKey, persistTime)
  end

  -- Update the expire time
  redis.call('SET', expireTimeKey, expireTime)

  -- Update the last queued time if the new time is later
  local currentQueuedTime = tonumber(redis.call('GET', lastQueuedTimeKey))
  if not currentQueuedTime or queuedTime > currentQueuedTime then
    redis.call('SET', lastQueuedTimeKey, queuedTime)
  end

  if mongoProjectId ~= '' then
    redis.call('SET', mongoProjectIdKey, mongoProjectId)
  end

  return 'ok'
  `,
})

/**
 * Atomically queues changes to the project history in Redis if the baseVersion matches.
 * Updates head snapshot, version, persist time, and expire time.
 *
 * Resolves on success to either 'ok' or 'ignore'.
 * @throws {BaseVersionConflictError} If the baseVersion does not match the current head version in Redis.
 * @throws {Error} If changes array is empty or if Redis operations fail.
 */
export async function queueChanges(
  projectId: string,
  headSnapshot: Snapshot,
  baseVersion: number,
  changes: Change[],
  opts: QueueChangesOptions = {}
): Promise<'ok' | 'ignore'> {
  if (!changes || changes.length === 0) {
    throw new Error('Cannot queue empty changes array')
  }

  const persistTime = opts.persistTime ?? Date.now() + MAX_PERSIST_DELAY_MS
  const expireTime = opts.expireTime ?? Date.now() + PROJECT_TTL_MS
  const queuedTime = opts.queuedTime ?? Date.now()
  const onlyIfExists = Boolean(opts.onlyIfExists)

  try {
    const keys = [
      keySchema.head({ projectId }),
      keySchema.headVersion({ projectId }),
      keySchema.changes({ projectId }),
      keySchema.expireTime({ projectId }),
      keySchema.persistTime({ projectId }),
      keySchema.lastQueuedTime({ projectId }),
      keySchema.mongoProjectId({ projectId }),
    ]

    const args = [
      baseVersion.toString(),
      JSON.stringify(headSnapshot.toRaw()),
      persistTime.toString(),
      expireTime.toString(),
      onlyIfExists.toString(), // Only queue changes if the snapshot already exists
      queuedTime.toString(),
      opts.mongoProjectId ?? '',
      ...changes.map(change => JSON.stringify(change.toRaw())), // Serialize changes
    ]

    // FIXME: parse the queue_changes status with zod instead of annotating the untyped script result
    const status: string = await rclient.queue_changes(keys, args)
    metrics.inc('chunk_store.redis.queue_changes', 1, { status })
    if (status === 'ok') {
      return status
    }
    if (status === 'ignore') {
      return status // skip changes when project does not exist and onlyIfExists is true
    }
    if (status === 'conflict') {
      throw new BaseVersionConflictError('base version mismatch', {
        projectId,
        baseVersion,
      })
    } else {
      throw new OError('unexpected result queuing changes', { status })
    }
  } catch (err) {
    if (err instanceof BaseVersionConflictError) {
      // Re-throw conflict errors directly
      throw err
    }
    metrics.inc('chunk_store.redis.queue_changes', 1, { status: 'error' })
    throw err
  }
}

rclient.defineCommand('get_state', {
  numberOfKeys: 7,
  lua: `
    local headSnapshotKey = KEYS[1]
    local headVersionKey = KEYS[2]
    local persistedVersionKey = KEYS[3]
    local expireTimeKey = KEYS[4]
    local persistTimeKey = KEYS[5]
    local changesKey = KEYS[6]
    local lastQueuedTimeKey = KEYS[7]

    local headSnapshot = redis.call('GET', headSnapshotKey)
    local headVersion = redis.call('GET', headVersionKey)
    local persistedVersion = redis.call('GET', persistedVersionKey)
    local expireTime = redis.call('GET', expireTimeKey)
    local persistTime = redis.call('GET', persistTimeKey)
    local changes = redis.call('LRANGE', changesKey, 0, -1) -- Get all changes in the list
    local lastQueuedTime = redis.call('GET', lastQueuedTimeKey)

    return {headSnapshot, headVersion, persistedVersion, expireTime, persistTime, changes, lastQueuedTime}
  `,
})

/**
 * Retrieves the entire state associated with a project from Redis atomically.
 * @throws {Error} If Redis operations fail.
 */
export async function getState(projectId: string): Promise<ProjectState> {
  const keys = [
    keySchema.head({ projectId }),
    keySchema.headVersion({ projectId }),
    keySchema.persistedVersion({ projectId }),
    keySchema.expireTime({ projectId }),
    keySchema.persistTime({ projectId }),
    keySchema.changes({ projectId }),
    keySchema.lastQueuedTime({ projectId }),
  ]

  // Pass keys individually, not as an array
  // FIXME: parse the get_state result with zod (including the head snapshot and change JSON) instead of annotating it
  const result = await rclient.get_state(...keys)

  const [
    rawHeadSnapshot,
    rawHeadVersion,
    rawPersistedVersion,
    rawExpireTime,
    rawPersistTime,
    rawChanges,
    rawLastQueuedTime,
  ]: [
    string | null,
    string | null,
    string | null,
    string | null,
    string | null,
    string[] | null,
    string | null,
  ] = result

  // Safely parse values, providing defaults or nulls if necessary
  const headSnapshot = rawHeadSnapshot
    ? JSON.parse(rawHeadSnapshot)
    : rawHeadSnapshot
  const headVersion = rawHeadVersion ? parseInt(rawHeadVersion, 10) : null // Should always exist if result is not null
  const persistedVersion = rawPersistedVersion
    ? parseInt(rawPersistedVersion, 10)
    : null
  const expireTime = rawExpireTime ? parseInt(rawExpireTime, 10) : null
  const persistTime = rawPersistTime ? parseInt(rawPersistTime, 10) : null
  // FIXME: parse each change with zod instead of asserting RawChange
  const changes = rawChanges
    ? rawChanges.map(raw => JSON.parse(raw) as RawChange)
    : null
  const lastQueuedTime = rawLastQueuedTime
    ? parseInt(rawLastQueuedTime, 10)
    : null

  return {
    headSnapshot,
    headVersion,
    persistedVersion,
    expireTime,
    persistTime,
    changes,
    lastQueuedTime,
  }
}

rclient.defineCommand('get_changes_since_version', {
  numberOfKeys: 2,
  lua: `
    local headVersionKey = KEYS[1]
    local changesKey = KEYS[2]

    local requestedVersion = tonumber(ARGV[1])

    -- Check if head version exists
    local headVersion = tonumber(redis.call('GET', headVersionKey))
    if not headVersion then
      return {'not_found'}
    end

    -- If requested version equals head version, return empty array
    if requestedVersion == headVersion then
      return {'ok', {}}
    end

    -- If requested version is greater than head version, return error
    if requestedVersion > headVersion then
      return {'out_of_bounds'}
    end

    -- Get length of changes list
    local changesCount = redis.call('LLEN', changesKey)

    -- Check if requested version is too old (changes already removed from buffer)
    if requestedVersion < (headVersion - changesCount) then
      return {'out_of_bounds'}
    end

    -- Calculate the starting index, using negative indexing to count backwards
    -- from the end of the list
    local startIndex = requestedVersion - headVersion

    -- Get changes using LRANGE
    local changes = redis.call('LRANGE', changesKey, startIndex, -1)

    return {'ok', changes}
  `,
})

/**
 * Retrieves changes since a specific version for a project from Redis.
 *
 * The changes are only included when the status is 'ok'.
 * @throws {Error} If Redis operations fail.
 */
export async function getChangesSinceVersion(
  projectId: string,
  version: number
): Promise<ChangesSinceVersionResult> {
  try {
    const keys = [
      keySchema.headVersion({ projectId }),
      keySchema.changes({ projectId }),
    ]

    const args = [version.toString()]

    // FIXME: parse the get_changes_since_version result with zod instead of annotating it
    const result: [
      ChangesSinceVersionResult['status'],
      (string | RawChange)[]?,
    ] = await rclient.get_changes_since_version(keys, args)
    const status = result[0]

    if (status === 'ok') {
      // If status is OK, parse the changes
      const changes = result[1]
        ? result[1]
            .map((rawChange: string | RawChange) =>
              typeof rawChange === 'string' ? JSON.parse(rawChange) : rawChange
            )
            // FIXME: use Change.mustFromRaw(), which always returns a Change, instead of casting the result of fromRaw()
            // queued entries are always serialised changes, never null
            .map(raw => Change.fromRaw(raw) as Change)
        : []

      metrics.inc('chunk_store.redis.get_changes_since_version', 1, {
        status: 'success',
      })
      return { status, changes }
    } else {
      // For other statuses, just return the status
      metrics.inc('chunk_store.redis.get_changes_since_version', 1, {
        status,
      })
      return { status }
    }
  } catch (err) {
    metrics.inc('chunk_store.redis.get_changes_since_version', 1, {
      status: 'error',
    })
    throw err
  }
}

rclient.defineCommand('get_non_persisted_changes', {
  numberOfKeys: 5,
  lua: `
    local headVersionKey = KEYS[1]
    local persistedVersionKey = KEYS[2]
    local changesKey = KEYS[3]
    local lastQueuedTimeKey = KEYS[4]
    local mongoProjectIdKey = KEYS[5]
    local baseVersion = tonumber(ARGV[1])
    local maxChanges = tonumber(ARGV[2])

    -- Check if head version exists
    local headVersion = tonumber(redis.call('GET', headVersionKey))
    if not headVersion then
      return {'not_found'}
    end

    -- Check if persisted version exists
    local persistedVersion = tonumber(redis.call('GET', persistedVersionKey))
    if not persistedVersion then
      local changesCount = tonumber(redis.call('LLEN', changesKey))
      persistedVersion = headVersion - changesCount
    end

    if baseVersion < persistedVersion or baseVersion > headVersion then
      return {'out_of_bounds'}
    elseif baseVersion == headVersion then
      return {'ok', {}, redis.call('GET', lastQueuedTimeKey), redis.call('GET', mongoProjectIdKey)}
    else
      local numChanges = headVersion - baseVersion

      local endIndex, expectedChanges
      if maxChanges > 0 and maxChanges < numChanges then
        -- return only the first maxChanges changes; the end index is inclusive
        endIndex = -numChanges + maxChanges - 1
        expectedChanges = maxChanges
      else
        endIndex = -1
        expectedChanges = numChanges
      end

      local changes = redis.call('LRANGE', changesKey, -numChanges, endIndex)

      if #changes < expectedChanges then
        -- We didn't get as many changes as we expected
        return {'out_of_bounds'}
      end

      return {'ok', changes, redis.call('GET', lastQueuedTimeKey), redis.call('GET', mongoProjectIdKey)}
    end
  `,
})

/**
 * Retrieves non-persisted changes for a project from Redis.
 *
 * Resolves to changes that can be applied on top of baseVersion. An empty
 * array means that the project doesn't have changes to persist.
 * opts.maxChanges limits the number of changes returned; 0 (the default) means no limit.
 *
 * @throws {Error} If Redis operations fail.
 */
export async function getNonPersistedChanges(
  projectId: string,
  baseVersion: number,
  opts: { maxChanges?: number } = {}
): Promise<Change[]> {
  const { changes } = await getNonPersistedChangesWithLastQueuedTime(
    projectId,
    baseVersion,
    opts
  )
  return changes
}

/**
 * Like getNonPersistedChanges, but also resolves to when changes were last queued, as a timestamp (ms since epoch) if known,
 * and to the mongo id that an editor queued changes with, if any.
 */
export async function getNonPersistedChangesWithLastQueuedTime(
  projectId: string,
  baseVersion: number,
  opts: { maxChanges?: number } = {}
): Promise<{
  changes: Change[]
  lastQueuedTime: number | null
  mongoProjectId: string | null
}> {
  // FIXME: parse the get_non_persisted_changes result with zod instead of annotating it
  let result: [string, string[], string | null, string | null]
  try {
    result = await rclient.get_non_persisted_changes(
      keySchema.headVersion({ projectId }),
      keySchema.persistedVersion({ projectId }),
      keySchema.changes({ projectId }),
      keySchema.lastQueuedTime({ projectId }),
      keySchema.mongoProjectId({ projectId }),
      baseVersion.toString(),
      opts.maxChanges ?? 0
    )
  } catch (err) {
    metrics.inc('chunk_store.redis.get_non_persisted_changes', 1, {
      status: 'error',
    })
    throw err
  }

  const status = result[0]
  metrics.inc('chunk_store.redis.get_non_persisted_changes', 1, {
    status,
  })

  if (status === 'ok') {
    return {
      // FIXME: use Change.mustFromRaw(), which always returns a Change, instead of casting the result of fromRaw()
      // queued entries are always serialised changes, never null
      changes: result[1].map(
        json => Change.fromRaw(JSON.parse(json)) as Change
      ),
      lastQueuedTime: result[2] ? parseInt(result[2], 10) : null,
      mongoProjectId: result[3] || null,
    }
  } else if (status === 'not_found') {
    return { changes: [], lastQueuedTime: null, mongoProjectId: null }
  } else if (status === 'out_of_bounds') {
    throw new VersionOutOfBoundsError(
      "Non-persisted changes can't be applied to base version",
      { projectId, baseVersion }
    )
  } else {
    throw new OError('unknown status for get_non_persisted_changes', {
      projectId,
      baseVersion,
      status,
    })
  }
}

rclient.defineCommand('set_persisted_version', {
  numberOfKeys: 4,
  lua: `
    local headVersionKey = KEYS[1]
    local persistedVersionKey = KEYS[2]
    local persistTimeKey = KEYS[3]
    local changesKey = KEYS[4]

    local newPersistedVersion = tonumber(ARGV[1])
    local maxPersistedChanges = tonumber(ARGV[2])

    -- Check if head version exists
    local headVersion = tonumber(redis.call('GET', headVersionKey))
    if not headVersion then
      return 'not_found'
    end

    -- Get current persisted version
    local persistedVersion = tonumber(redis.call('GET', persistedVersionKey))
    if persistedVersion and persistedVersion > newPersistedVersion then
      return 'too_low'
    end

    -- Refuse to set a persisted version that is higher than the head version
    if newPersistedVersion > headVersion then
      return 'too_high'
    end

    -- Set the persisted version
    redis.call('SET', persistedVersionKey, newPersistedVersion)

    -- Clear the persist time if the persisted version now matches the head version
    if newPersistedVersion == headVersion then
      redis.call('DEL', persistTimeKey)
    end

    -- Calculate the starting index, to keep only maxPersistedChanges beyond the persisted version
    -- Using negative indexing to count backwards from the end of the list
    local startIndex = newPersistedVersion - headVersion - maxPersistedChanges

    -- Trim the changes list to keep only the specified number of changes beyond persisted version
    if startIndex < 0 then
      redis.call('LTRIM', changesKey, startIndex, -1)
    end

    return 'ok'
  `,
})

/**
 * Sets the persisted version for a project in Redis and trims the changes list.
 *
 * Resolves to the status returned by the script, e.g. 'ok' or 'not_found'.
 * @throws {Error} If Redis operations fail.
 */
export async function setPersistedVersion(
  projectId: string,
  persistedVersion: number
): Promise<string> {
  try {
    const keys = [
      keySchema.headVersion({ projectId }),
      keySchema.persistedVersion({ projectId }),
      keySchema.persistTime({ projectId }),
      keySchema.changes({ projectId }),
    ]

    const args = [persistedVersion.toString(), MAX_PERSISTED_CHANGES.toString()]

    // FIXME: parse the set_persisted_version status with zod instead of annotating the untyped script result
    const status: string = await rclient.set_persisted_version(keys, args)

    metrics.inc('chunk_store.redis.set_persisted_version', 1, {
      status,
    })

    if (status === 'too_high') {
      throw new VersionOutOfBoundsError(
        'Persisted version cannot be higher than head version',
        { projectId, persistedVersion }
      )
    }

    return status
  } catch (err) {
    metrics.inc('chunk_store.redis.set_persisted_version', 1, {
      status: 'error',
    })
    throw err
  }
}

rclient.defineCommand('hard_delete_project', {
  numberOfKeys: 8,
  lua: `
    local headKey = KEYS[1]
    local headVersionKey = KEYS[2]
    local persistedVersionKey = KEYS[3]
    local expireTimeKey = KEYS[4]
    local persistTimeKey = KEYS[5]
    local changesKey = KEYS[6]
    local lastQueuedTimeKey = KEYS[7]
    local mongoProjectIdKey = KEYS[8]
    -- Delete all keys associated with the project
    redis.call('DEL',
      headKey,
      headVersionKey,
      persistedVersionKey,
      expireTimeKey,
      persistTimeKey,
      changesKey,
      lastQueuedTimeKey,
      mongoProjectIdKey
    )
      return 'ok'
  `,
})

/** Hard delete a project from Redis by removing all keys associated with it.
 * This is only to be used when a project is **permanently** deleted.
 * DO NOT USE THIS FOR ANY OTHER PURPOSES AS IT WILL REMOVE NON-PERSISTED CHANGES.
 * Resolves to 'ok' on success.
 * @throws {Error} If Redis operations fail.
 */
export async function hardDeleteProject(projectId: string): Promise<string> {
  try {
    // FIXME: parse the hard_delete_project status with zod instead of annotating the untyped script result
    const status: string = await rclient.hard_delete_project(
      keySchema.head({ projectId }),
      keySchema.headVersion({ projectId }),
      keySchema.persistedVersion({ projectId }),
      keySchema.expireTime({ projectId }),
      keySchema.persistTime({ projectId }),
      keySchema.changes({ projectId }),
      keySchema.lastQueuedTime({ projectId }),
      keySchema.mongoProjectId({ projectId })
    )
    metrics.inc('chunk_store.redis.hard_delete_project', 1, { status })
    return status
  } catch (err) {
    metrics.inc('chunk_store.redis.hard_delete_project', 1, { status: 'error' })
    throw err
  }
}

rclient.defineCommand('set_expire_time', {
  numberOfKeys: 2,
  lua: `
    local expireTimeKey = KEYS[1]
    local headVersionKey = KEYS[2]
    local expireTime = tonumber(ARGV[1])

    -- Only set the expire time if the project is loaded in Redis
    local headVersion = redis.call('GET', headVersionKey)
    if headVersion then
      redis.call('SET', expireTimeKey, expireTime)
    end
  `,
})

/**
 * Sets the expire version for a project in Redis
 *
 * expireTime is the timestamp (ms since epoch) when the project buffer should expire if inactive.
 */
export async function setExpireTime(
  projectId: string,
  expireTime: number
): Promise<void> {
  try {
    await rclient.set_expire_time(
      keySchema.expireTime({ projectId }),
      keySchema.headVersion({ projectId }),
      expireTime.toString()
    )
    metrics.inc('chunk_store.redis.set_expire_time', 1, { status: 'success' })
  } catch (err) {
    metrics.inc('chunk_store.redis.set_expire_time', 1, { status: 'error' })
    throw err
  }
}

rclient.defineCommand('expire_project', {
  numberOfKeys: 8,
  lua: `
    local headKey = KEYS[1]
    local headVersionKey = KEYS[2]
    local changesKey = KEYS[3]
    local persistedVersionKey = KEYS[4]
    local persistTimeKey = KEYS[5]
    local expireTimeKey = KEYS[6]
    local lastQueuedTimeKey = KEYS[7]
    local mongoProjectIdKey = KEYS[8]

    local headVersion = tonumber(redis.call('GET', headVersionKey))
    if not headVersion then
      return 'not-found'
    end

    local persistedVersion = tonumber(redis.call('GET', persistedVersionKey))
    if not persistedVersion or persistedVersion ~= headVersion then
      return 'not-persisted'
    end

    redis.call('DEL',
      headKey,
      headVersionKey,
      changesKey,
      persistedVersionKey,
      persistTimeKey,
      expireTimeKey,
      lastQueuedTimeKey,
      mongoProjectIdKey
    )
    return 'success'
  `,
})

export async function expireProject(projectId: string): Promise<string> {
  try {
    // FIXME: parse the expire_project status with zod instead of annotating the untyped script result
    const status: string = await rclient.expire_project(
      keySchema.head({ projectId }),
      keySchema.headVersion({ projectId }),
      keySchema.changes({ projectId }),
      keySchema.persistedVersion({ projectId }),
      keySchema.persistTime({ projectId }),
      keySchema.expireTime({ projectId }),
      keySchema.lastQueuedTime({ projectId }),
      keySchema.mongoProjectId({ projectId })
    )
    metrics.inc('chunk_store.redis.expire_project', 1, {
      status,
    })
    return status
  } catch (err) {
    metrics.inc('chunk_store.redis.expire_project', 1, {
      status: 'error',
    })
    throw err
  }
}

rclient.defineCommand('claim_job', {
  numberOfKeys: 1,
  lua: `
    local jobTimeKey = KEYS[1]
    local currentTime = tonumber(ARGV[1])
    local retryDelay = tonumber(ARGV[2])

    local jobTime = tonumber(redis.call('GET', jobTimeKey))
    if not jobTime then
      return {'no-job'}
    end

    local msUntilReady = jobTime - currentTime
    if msUntilReady <= 0 then
      local retryTime = currentTime + retryDelay
      redis.call('SET', jobTimeKey, retryTime)
      return {'ok', retryTime}
    else
      return {'wait', msUntilReady}
    end
  `,
})

rclient.defineCommand('close_job', {
  numberOfKeys: 1,
  lua: `
    local jobTimeKey = KEYS[1]
    local expectedJobTime = tonumber(ARGV[1])

    local jobTime = tonumber(redis.call('GET', jobTimeKey))
    if jobTime and jobTime == expectedJobTime then
      redis.call('DEL', jobTimeKey)
    end
  `,
})

/**
 * Claim an expire job
 */
export async function claimExpireJob(projectId: string): Promise<Job> {
  return await claimJob(keySchema.expireTime({ projectId }))
}

/**
 * Claim a persist job
 */
export async function claimPersistJob(projectId: string): Promise<Job> {
  return await claimJob(keySchema.persistTime({ projectId }))
}

/**
 * Claim a persist or expire job
 *
 * jobKey is the Redis key containing the time at which the job is ready.
 */
async function claimJob(jobKey: string): Promise<Job> {
  // FIXME: parse the claim_job result with zod as a union of tuples (ok/wait/no-job) and narrow on result[0], which removes the cast below
  let result: [string, string?], status
  try {
    result = await rclient.claim_job(jobKey, Date.now(), RETRY_DELAY_MS)
    status = result[0]
    metrics.inc('chunk_store.redis.claim_job', 1, { status })
  } catch (err) {
    metrics.inc('chunk_store.redis.claim_job', 1, { status: 'error' })
    throw err
  }

  if (status === 'ok') {
    return new Job(jobKey, parseInt(result[1] as string, 10))
  } else if (status === 'wait') {
    throw new JobNotReadyError('job not ready', {
      jobKey,
      retryTime: result[1],
    })
  } else if (status === 'no-job') {
    throw new JobNotFoundError('job not found', { jobKey })
  } else {
    throw new OError('unknown status for claim_job', { jobKey, status })
  }
}

/**
 * Handle for a claimed job
 */
class Job {
  redisKey: string
  claimTimestamp: number

  constructor(redisKey: string, claimTimestamp: number) {
    this.redisKey = redisKey
    this.claimTimestamp = claimTimestamp
  }

  async close(): Promise<void> {
    try {
      await rclient.close_job(this.redisKey, this.claimTimestamp.toString())
      metrics.inc('chunk_store.redis.close_job', 1, { status: 'success' })
    } catch (err) {
      metrics.inc('chunk_store.redis.close_job', 1, { status: 'error' })
      throw err
    }
  }
}

export type { Job }
