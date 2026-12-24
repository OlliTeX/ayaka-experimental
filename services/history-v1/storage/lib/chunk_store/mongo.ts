import { ObjectId, ReadPreference, MongoError } from 'mongodb'
import type { ClientSession, Document, UpdateOptions, WithId } from 'mongodb'

import { Chunk, HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'
import OError from '@overleaf/o-error'
import Settings from '@overleaf/settings'
import assert from '../assert.ts'
import * as mongodb from '../mongodb.ts'
import { ChunkVersionConflictError } from './errors.ts'
import type {
  ChunkRecord,
  ConfirmCreateOptions,
  ConfirmUpdateOptions,
  GetChunkForVersionOptions,
  GetLatestChunkOptions,
  OldChunk,
} from './types.ts'

const DUPLICATE_KEY_ERROR_CODE = 11000

/**
 * Get the latest chunk's metadata from the database
 */
export async function getLatestChunk(
  projectId: string,
  opts: GetLatestChunkOptions = {}
): Promise<ChunkRecord | null> {
  assert.mongoId(projectId, 'bad projectId')
  const { readOnly = false } = opts

  const record = await mongodb.chunks.findOne(
    {
      projectId: new ObjectId(projectId),
      state: { $in: ['active', 'closed'] },
    },
    {
      sort: { startVersion: -1 },
      readPreference: readOnly
        ? ReadPreference.secondaryPreferred
        : ReadPreference.primary,
    }
  )
  if (record == null) {
    return null
  }
  return chunkFromRecord(record)
}

/**
 * Get the metadata for the chunk that contains the given version.
 *
 * With opts.preferNewer, if the version is at the boundary of two chunks, return the newer chunk.
 */
export async function getChunkForVersion(
  projectId: string,
  version: number,
  opts: GetChunkForVersionOptions = {}
): Promise<ChunkRecord> {
  assert.mongoId(projectId, 'bad projectId')
  assert.integer(version, 'bad version')

  const record = await mongodb.chunks.findOne(
    {
      projectId: new ObjectId(projectId),
      state: { $in: ['active', 'closed'] },
      startVersion: { $lte: version },
      endVersion: { $gte: version },
    },
    { sort: { startVersion: opts.preferNewer ? -1 : 1 } }
  )
  if (record == null) {
    throw new Chunk.VersionNotFoundError(projectId, version)
  }
  return chunkFromRecord(record)
}

/**
 * Get the metadata for the chunk that contains the version that was current at
 * the given timestamp.
 */
export async function getChunkForTimestamp(
  projectId: string,
  timestamp: Date
): Promise<ChunkRecord> {
  assert.mongoId(projectId, 'bad projectId')
  assert.date(timestamp, 'bad timestamp')

  const record = await mongodb.chunks.findOne(
    {
      projectId: new ObjectId(projectId),
      state: { $in: ['active', 'closed'] },
      endTimestamp: { $gte: timestamp },
    },
    // We use the index on the startVersion for sorting records. This assumes
    // that timestamps go up with each version.
    { sort: { startVersion: 1 } }
  )

  if (record == null) {
    // Couldn't find a chunk that had modifications after the given timestamp.
    // Fetch the latest chunk instead.
    const chunk = await getLatestChunk(projectId)
    if (chunk == null) {
      throw new Chunk.BeforeTimestampNotFoundError(projectId, timestamp)
    }
    return chunk
  }

  return chunkFromRecord(record)
}

/**
 * Get all of a project's chunk ids
 */
export async function getProjectChunkIds(
  projectId: string
): Promise<ObjectId[]> {
  assert.mongoId(projectId, 'bad projectId')

  const cursor = mongodb.chunks.find(
    {
      projectId: new ObjectId(projectId),
      state: { $in: ['active', 'closed'] },
    },
    { projection: { _id: 1 } }
  )
  return await cursor.map(record => record._id).toArray()
}

/**
 * Get all of a projects chunks directly
 */
export async function getProjectChunks(
  projectId: string
): Promise<ChunkRecord[]> {
  assert.mongoId(projectId, 'bad projectId')

  const cursor = mongodb.chunks
    .find(
      {
        projectId: new ObjectId(projectId),
        state: { $in: ['active', 'closed'] },
      },
      { projection: { state: 0 } }
    )
    .sort({ startVersion: 1 })
  return await cursor.map(chunkFromRecord).toArray()
}

/**
 * Copy the data structures for a given project.
 */
export async function clone(
  sourceProjectId: string,
  targetProjectId: string
): Promise<Map<string, string>> {
  assert.mongoId(targetProjectId, 'bad target projectId')
  assert.mongoId(sourceProjectId, 'bad source projectId')

  const cursor = mongodb.chunks.find(
    {
      projectId: new ObjectId(sourceProjectId),
      state: { $in: ['active', 'closed'] },
    },
    { projection: { projectId: 0 } }
  )

  const chunkIds = new Map<string, string>()
  const batch: Document[] = []
  async function flushBatch() {
    await mongodb.chunks.insertMany(batch)
    batch.length = 0
  }
  for await (const chunk of cursor) {
    const newChunkId = new ObjectId()
    chunkIds.set(chunk._id.toString(), newChunkId.toString())
    batch.push({
      ...chunk,
      _id: newChunkId,
      projectId: new ObjectId(targetProjectId),
    })
    if (batch.length > 100) await flushBatch()
  }
  if (batch.length > 0) await flushBatch()
  return chunkIds
}

/**
 * Insert a pending chunk before sending it to object storage.
 */
export async function insertPendingChunk(
  projectId: string,
  chunk: Chunk
): Promise<string> {
  assert.mongoId(projectId, 'bad projectId')
  assert.instance(chunk, Chunk, 'bad chunk')

  const chunkId = new ObjectId()
  await mongodb.chunks.insertOne({
    _id: chunkId,
    projectId: new ObjectId(projectId),
    startVersion: chunk.getStartVersion(),
    endVersion: chunk.getEndVersion(),
    endTimestamp: chunk.getEndTimestamp(),
    state: 'pending',
    updatedAt: new Date(),
  })
  return chunkId.toString()
}

/**
 * Record that a new chunk was created.
 */
export async function confirmCreate(
  projectId: string,
  chunk: Chunk,
  chunkId: string,
  opts: ConfirmCreateOptions = {}
): Promise<void> {
  assert.mongoId(projectId, 'bad projectId')
  assert.instance(chunk, Chunk, 'bad newChunk')
  assert.mongoId(chunkId, 'bad newChunkId')

  await mongodb.client.withSession(async session => {
    await session.withTransaction(async () => {
      if (opts.oldChunkId != null) {
        await closeChunk(projectId, opts.oldChunkId, { session })
      }

      await activateChunk(projectId, chunkId, { session })

      await updateProjectRecord(
        projectId,
        chunk,
        opts.earliestChangeTimestamp,
        { session }
      )
    })
  })
}

/**
 * Write the metadata to the project record
 */
export async function updateProjectRecord(
  projectId: string | number,
  chunk: Chunk,
  earliestChangeTimestamp: Date | undefined,
  mongoOpts: UpdateOptions = {}
): Promise<void> {
  if (!Settings.backupStore) {
    return
  }
  // record the end version against the project
  await mongodb.projects.updateOne(
    {
      'overleaf.history.id': projectId, // string for Object ids, number for postgres ids
    },
    {
      // always store the latest end version and timestamp for the chunk
      $max: {
        'overleaf.history.currentEndVersion': chunk.getEndVersion(),
        'overleaf.history.currentEndTimestamp': chunk.getEndTimestamp(),
        'overleaf.history.updatedAt': new Date(),
      },
      // store the first pending change timestamp for the chunk, this will
      // be cleared every time a backup is completed.
      $min: {
        'overleaf.backup.pendingChangeAt':
          earliestChangeTimestamp || chunk.getEndTimestamp() || new Date(),
      },
    },
    mongoOpts
  )
}

/**
 * Record an edit on the project record, as shown on the project dashboard.
 *
 * @param historyId - string for Object ids, number for postgres ids
 */
export async function markProjectAsUpdated(
  historyId: string | number,
  lastUpdated: Date,
  lastUpdatedBy: string | null
): Promise<void> {
  await mongodb.projects.updateOne(
    {
      'overleaf.history.id': historyId,
      // Below this stage, document-updater records edits when it flushes them.
      'overleaf.history.otMigrationStage': { $gte: HISTORY_FILE_TREE_STAGE },
      lastUpdated: { $lte: lastUpdated },
    },
    {
      $set: {
        lastUpdated,
        lastUpdatedBy: lastUpdatedBy ? new ObjectId(lastUpdatedBy) : null,
      },
    }
  )
}

export async function lookupMongoProjectIdFromHistoryId(
  historyId: number
): Promise<string> {
  const project = await mongodb.projects.findOne(
    // string for Object ids, number for postgres ids
    { 'overleaf.history.id': historyId },
    { projection: { _id: 1 } }
  )
  if (!project) {
    // should not happen: We flush before allowing a project to be soft-deleted.
    throw new OError('mongo project not found by history id', { historyId })
  }
  return project._id.toString()
}

export async function resolveHistoryIdToMongoProjectId(
  projectId: string
): Promise<string> {
  return projectId
}

export async function isNotifiableProject(
  mongoProjectId: string
): Promise<boolean> {
  const project = await mongodb.projects.findOne(
    {
      _id: new ObjectId(mongoProjectId),
      // Below this stage, document-updater triggers the notifications.
      'overleaf.history.otMigrationStage': { $gte: HISTORY_FILE_TREE_STAGE },
      $or: [
        { 'collaberator_refs.0': { $exists: true } },
        { 'readOnly_refs.0': { $exists: true } },
        { 'reviewer_refs.0': { $exists: true } },
        { 'tokenAccessReadAndWrite_refs.0': { $exists: true } },
      ],
    },
    {
      projection: { _id: 1 },
      readPreference: ReadPreference.secondaryPreferred,
    }
  )
  return project != null
}

export async function ownerHasDropbox(
  mongoProjectId: string
): Promise<boolean> {
  const project = await mongodb.projects.findOne(
    {
      _id: new ObjectId(mongoProjectId),
      // Below this stage, document-updater pushes edits to Dropbox.
      'overleaf.history.otMigrationStage': { $gte: HISTORY_FILE_TREE_STAGE },
    },
    {
      projection: { owner_ref: 1 },
      readPreference: ReadPreference.secondaryPreferred,
    }
  )
  if (!project?.owner_ref) return false
  const ownerWithDropbox = await mongodb.users.findOne(
    {
      _id: project.owner_ref,
      'dropbox.access_token.uid': { $ne: null },
    },
    {
      projection: { _id: 1 },
      readPreference: ReadPreference.secondaryPreferred,
    }
  )
  return ownerWithDropbox != null
}

/**
 * Record that a chunk was replaced by a new one.
 */
export async function confirmUpdate(
  projectId: string,
  oldChunkId: string,
  newChunk: Chunk,
  newChunkId: string,
  opts: ConfirmUpdateOptions = {}
): Promise<void> {
  assert.mongoId(projectId, 'bad projectId')
  assert.mongoId(oldChunkId, 'bad oldChunkId')
  assert.instance(newChunk, Chunk, 'bad newChunk')
  assert.mongoId(newChunkId, 'bad newChunkId')

  await mongodb.client.withSession(async session => {
    await session.withTransaction(async () => {
      await deleteActiveChunk(projectId, oldChunkId, { session })

      await activateChunk(projectId, newChunkId, { session })

      await updateProjectRecord(
        projectId,
        newChunk,
        opts.earliestChangeTimestamp,
        { session }
      )
    })
  })
}

/**
 * Activate a pending chunk
 */
async function activateChunk(
  projectId: string,
  chunkId: string,
  opts: { session?: ClientSession } = {}
): Promise<void> {
  assert.mongoId(projectId, 'bad projectId')
  assert.mongoId(chunkId, 'bad chunkId')

  let result
  try {
    result = await mongodb.chunks.updateOne(
      {
        _id: new ObjectId(chunkId),
        projectId: new ObjectId(projectId),
        state: 'pending',
      },
      { $set: { state: 'active', updatedAt: new Date() } },
      opts
    )
  } catch (err) {
    if (err instanceof MongoError && err.code === DUPLICATE_KEY_ERROR_CODE) {
      throw new ChunkVersionConflictError('chunk start version is not unique', {
        projectId,
        chunkId,
      })
    } else {
      throw err
    }
  }
  if (result.matchedCount === 0) {
    throw new OError('pending chunk not found', { projectId, chunkId })
  }
}

/**
 * Close a chunk
 *
 * A closed chunk is one that can't be extended anymore.
 */
async function closeChunk(
  projectId: string,
  chunkId: string,
  opts: { session?: ClientSession } = {}
): Promise<void> {
  const result = await mongodb.chunks.updateOne(
    {
      _id: new ObjectId(chunkId),
      projectId: new ObjectId(projectId),
      state: 'active',
    },
    { $set: { state: 'closed' } },
    opts
  )

  if (result.matchedCount === 0) {
    throw new ChunkVersionConflictError('unable to close chunk', {
      projectId,
      chunkId,
    })
  }
}

/**
 * Delete an active chunk
 *
 * This is used to delete chunks that are in the process of being extended. It
 * will refuse to delete chunks that are already closed and can therefore not be
 * extended.
 */
async function deleteActiveChunk(
  projectId: string,
  chunkId: string,
  opts: { session?: ClientSession } = {}
): Promise<void> {
  const updateResult = await mongodb.chunks.updateOne(
    {
      _id: new ObjectId(chunkId),
      projectId: new ObjectId(projectId),
      state: 'active',
    },
    { $set: { state: 'deleted', updatedAt: new Date() } },
    opts
  )

  if (updateResult.matchedCount === 0) {
    throw new ChunkVersionConflictError('unable to delete active chunk', {
      projectId,
      chunkId,
    })
  }
}

/**
 * Delete a chunk.
 */
export async function deleteChunk(
  projectId: string,
  chunkId: string,
  mongoOpts: UpdateOptions = {}
): Promise<void> {
  assert.mongoId(projectId, 'bad projectId')
  assert.mongoId(chunkId, 'bad chunkId')

  await mongodb.chunks.updateOne(
    { _id: new ObjectId(chunkId), projectId: new ObjectId(projectId) },
    { $set: { state: 'deleted', updatedAt: new Date() } },
    mongoOpts
  )
}

/**
 * Delete all of a project's chunks
 */
export async function deleteProjectChunks(projectId: string): Promise<void> {
  assert.mongoId(projectId, 'bad projectId')

  await mongodb.chunks.updateMany(
    {
      projectId: new ObjectId(projectId),
      state: { $in: ['active', 'closed'] },
    },
    { $set: { state: 'deleted', updatedAt: new Date() } }
  )
}

/**
 * Get a batch of old chunks for deletion
 */
export async function getOldChunksBatch(
  count: number,
  minAgeSecs: number
): Promise<OldChunk[]> {
  const maxUpdatedAt = new Date(Date.now() - minAgeSecs * 1000)
  const batch: OldChunk[] = []

  // We need to fetch one state at a time to take advantage of the partial
  // indexes on the chunks collection.
  //
  // Mongo 6.0 allows partial indexes that use the $in operator. When we reach
  // that Mongo version, we can create a partial index on both the deleted and
  // pending states and simplify this logic a bit.
  for (const state of ['deleted', 'pending']) {
    if (count === 0) {
      // There's no more space in the batch
      break
    }

    const cursor = mongodb.chunks
      .find(
        { state, updatedAt: { $lt: maxUpdatedAt } },
        {
          limit: count,
          projection: { _id: 1, projectId: 1 },
        }
      )
      .map(record => ({
        chunkId: record._id.toString(),
        projectId: record.projectId.toString(),
      }))

    for await (const record of cursor) {
      batch.push(record)
      count -= 1
    }
  }
  return batch
}

/**
 * Delete a batch of old chunks from the database
 */
export async function deleteOldChunks(chunkIds: string[]): Promise<void> {
  await mongodb.chunks.deleteMany({
    _id: { $in: chunkIds.map(id => new ObjectId(id)) },
    state: { $in: ['deleted', 'pending'] },
  })
}

/**
 * Build a chunk metadata object from the database record
 */
function chunkFromRecord(record: WithId<Document>): ChunkRecord {
  return {
    id: record._id.toString(),
    startVersion: record.startVersion,
    endVersion: record.endVersion,
    endTimestamp: record.endTimestamp,
  }
}
