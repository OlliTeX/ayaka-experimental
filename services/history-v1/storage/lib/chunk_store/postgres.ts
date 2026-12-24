import { Chunk } from '@overleaf/editor-core'
import type { Knex } from 'knex'

import assert from '../assert.ts'
import knex from '../knex.ts'
import knexReadOnly from '../knex_read_only.ts'
import { ChunkVersionConflictError } from './errors.ts'
import {
  updateProjectRecord,
  lookupMongoProjectIdFromHistoryId,
  markProjectAsUpdated as markMongoProjectAsUpdated,
} from './mongo.ts'
import type {
  ChunkRecord,
  ConfirmCreateOptions,
  ConfirmUpdateOptions,
  GetChunkForVersionOptions,
  GetLatestChunkOptions,
  OldChunk,
} from './types.ts'

const DUPLICATE_KEY_ERROR_CODE = '23505'

type ChunkRow = {
  id: number
  doc_id: number
  start_version: number
  end_version: number
  end_timestamp: Date | null
  closed?: boolean
}

/**
 * Get the latest chunk's metadata from the database
 */
export async function getLatestChunk(
  projectId: string,
  opts: GetLatestChunkOptions = {}
): Promise<ChunkRecord | null> {
  assert.postgresId(projectId, 'bad projectId')
  const { readOnly = false } = opts

  const record = await (readOnly ? knexReadOnly : knex)('chunks')
    .where('doc_id', parseInt(projectId, 10))
    .orderBy('end_version', 'desc')
    .first()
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
  assert.postgresId(projectId, 'bad projectId')

  const record = await knex('chunks')
    .where('doc_id', parseInt(projectId, 10))
    .where('start_version', '<=', version)
    .where('end_version', '>=', version)
    .orderBy('end_version', opts.preferNewer ? 'desc' : 'asc')
    .first()
  if (!record) {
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
  assert.postgresId(projectId, 'bad projectId')

  // This query will find the latest chunk after the timestamp (query orders
  // in reverse chronological order), OR the latest chunk
  // This accounts for the case where the timestamp is ahead of the chunk's
  // timestamp and therefore will not return any results
  const whereAfterEndTimestampOrLatestChunk = knex.raw(
    'end_timestamp >= ? ' +
      'OR id = ( ' +
      'SELECT id FROM chunks ' +
      'WHERE doc_id = ? ' +
      'ORDER BY end_version desc LIMIT 1' +
      ')',
    [timestamp, parseInt(projectId, 10)]
  )

  const record = await knex('chunks')
    .where('doc_id', parseInt(projectId, 10))
    .where(whereAfterEndTimestampOrLatestChunk)
    .orderBy('end_version')
    .first()
  if (!record) {
    throw new Chunk.BeforeTimestampNotFoundError(projectId, timestamp)
  }
  return chunkFromRecord(record)
}

/**
 * Build a chunk metadata object from the database record
 */
function chunkFromRecord(record: ChunkRow): ChunkRecord {
  return {
    id: record.id.toString(),
    startVersion: record.start_version,
    endVersion: record.end_version,
    endTimestamp: record.end_timestamp,
  }
}

/**
 * Get all of a project's chunk ids
 */
export async function getProjectChunkIds(projectId: string): Promise<number[]> {
  assert.postgresId(projectId, 'bad projectId')

  const records = await knex('chunks')
    .select('id')
    .where('doc_id', parseInt(projectId, 10))
  return records.map((record: { id: number }) => record.id)
}

/**
 * Get all of a projects chunks directly
 */
export async function getProjectChunks(
  projectId: string
): Promise<ChunkRecord[]> {
  assert.postgresId(projectId, 'bad projectId')

  const records = await knex('chunks')
    .select()
    .where('doc_id', parseInt(projectId, 10))
    .orderBy('end_version')
  return records.map(chunkFromRecord)
}
/**
 * Copy the data structures for a given project.
 */
export async function clone(
  sourceProjectId: string,
  targetProjectId: string
): Promise<Map<string, string>> {
  assert.postgresId(targetProjectId, 'bad target projectId')
  assert.postgresId(sourceProjectId, 'bad source projectId')

  const cursor = knex('chunks')
    .select()
    .where('doc_id', parseInt(sourceProjectId, 10))
    .stream()

  const chunkIds = new Map<string, string>()
  const batch: ChunkRow[] = []
  async function flushBatch() {
    const newIds = await knex.raw(
      "SELECT nextval('chunks_id_seq'::regclass)::integer AS chunk_id FROM generate_series(1, ?)",
      batch.length
    )
    const newRecords = []
    for (const [i, chunk] of batch.entries()) {
      const newId = newIds.rows[i].chunk_id
      chunkIds.set(chunk.id.toString(), newId.toString())
      newRecords.push({
        ...chunk,
        id: newId,
        doc_id: parseInt(targetProjectId, 10),
      })
    }
    await knex('chunks').insert(newRecords)
    batch.length = 0
  }
  for await (const chunk of cursor) {
    batch.push(chunk)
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
  assert.postgresId(projectId, 'bad projectId')

  const result = await knex.first(
    knex.raw("nextval('chunks_id_seq'::regclass)::integer as chunkid")
  )
  const chunkId = result.chunkid
  await knex('pending_chunks').insert({
    id: chunkId,
    doc_id: parseInt(projectId, 10),
    end_version: chunk.getEndVersion(),
    start_version: chunk.getStartVersion(),
    end_timestamp: chunk.getEndTimestamp(),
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
  assert.postgresId(projectId, 'bad projectId')

  await knex.transaction(async tx => {
    if (opts.oldChunkId != null) {
      await _assertChunkIsNotClosed(tx, projectId, opts.oldChunkId)
      await _closeChunk(tx, projectId, opts.oldChunkId)
    }
    await Promise.all([
      _deletePendingChunk(tx, projectId, chunkId),
      _insertChunk(tx, projectId, chunk, chunkId),
    ])
    await updateProjectRecord(
      // The history id in Mongo is an integer for Postgres projects
      parseInt(projectId, 10),
      chunk,
      opts.earliestChangeTimestamp
    )
  })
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
  assert.postgresId(projectId, 'bad projectId')

  await knex.transaction(async tx => {
    await _assertChunkIsNotClosed(tx, projectId, oldChunkId)
    await _deleteChunks(tx, { doc_id: projectId, id: oldChunkId })
    await Promise.all([
      _deletePendingChunk(tx, projectId, newChunkId),
      _insertChunk(tx, projectId, newChunk, newChunkId),
    ])
    await updateProjectRecord(
      // The history id in Mongo is an integer for Postgres projects
      parseInt(projectId, 10),
      newChunk,
      opts.earliestChangeTimestamp
    )
  })
}

/**
 * Delete a pending chunk
 */
async function _deletePendingChunk(
  tx: Knex,
  projectId: string,
  chunkId: string
): Promise<void> {
  await tx('pending_chunks')
    .where({
      doc_id: parseInt(projectId, 10),
      id: parseInt(chunkId, 10),
    })
    .del()
}

/**
 * Adds an active chunk
 */
async function _insertChunk(
  tx: Knex,
  projectId: string,
  chunk: Chunk,
  chunkId: string
): Promise<void> {
  const startVersion = chunk.getStartVersion()
  const endVersion = chunk.getEndVersion()
  try {
    await tx('chunks').insert({
      id: parseInt(chunkId, 10),
      doc_id: parseInt(projectId, 10),
      start_version: startVersion,
      end_version: endVersion,
      end_timestamp: chunk.getEndTimestamp(),
    })
  } catch (err) {
    if (
      err instanceof Error &&
      'code' in err &&
      err.code === DUPLICATE_KEY_ERROR_CODE
    ) {
      throw new ChunkVersionConflictError(
        'chunk start or end version is not unique',
        { projectId, chunkId, startVersion, endVersion }
      )
    }
    throw err
  }
}

/**
 * Check that a chunk is not closed
 *
 * This is used to synchronize chunk creations and extensions.
 */
async function _assertChunkIsNotClosed(
  tx: Knex,
  projectId: string,
  chunkId: string
): Promise<void> {
  const record = await tx('chunks')
    .forUpdate()
    .select('closed')
    .where('doc_id', parseInt(projectId, 10))
    .where('id', parseInt(chunkId, 10))
    .first()
  if (!record) {
    throw new ChunkVersionConflictError('unable to close chunk: not found', {
      projectId,
      chunkId,
    })
  }
  if (record.closed) {
    throw new ChunkVersionConflictError(
      'unable to close chunk: already closed',
      {
        projectId,
        chunkId,
      }
    )
  }
}

/**
 * Close a chunk
 *
 * A closed chunk can no longer be extended.
 */
async function _closeChunk(
  tx: Knex,
  projectId: string,
  chunkId: string
): Promise<void> {
  await tx('chunks')
    .update({ closed: true })
    .where('doc_id', parseInt(projectId, 10))
    .where('id', parseInt(chunkId, 10))
}

/**
 * Delete a chunk.
 */
export async function deleteChunk(
  projectId: string,
  chunkId: string
): Promise<void> {
  assert.postgresId(projectId, 'bad projectId')
  assert.chunkId(chunkId, 'bad chunkId')

  await _deleteChunks(knex, {
    doc_id: parseInt(projectId, 10),
    id: parseInt(chunkId, 10),
  })
}

/**
 * Delete all of a project's chunks
 */
export async function deleteProjectChunks(projectId: string): Promise<void> {
  assert.postgresId(projectId, 'bad projectId')

  await knex.transaction(async tx => {
    await _deleteChunks(knex, { doc_id: parseInt(projectId, 10) })
  })
}

/**
 * Delete many chunks
 */
async function _deleteChunks(
  tx: Knex,
  whereClause: { doc_id: number | string; id?: number | string }
): Promise<void> {
  const rows = await tx('chunks').where(whereClause).del().returning('*')
  if (rows.length === 0) {
    return
  }

  const oldChunks = rows.map((row: ChunkRow) => ({
    doc_id: row.doc_id,
    chunk_id: row.id,
    start_version: row.start_version,
    end_version: row.end_version,
    end_timestamp: row.end_timestamp,
    deleted_at: tx.fn.now(),
  }))
  await tx('old_chunks').insert(oldChunks)
}

/**
 * Get a batch of old chunks for deletion
 */
export async function getOldChunksBatch(
  count: number,
  minAgeSecs: number
): Promise<OldChunk[]> {
  const maxDeletedAt = new Date(Date.now() - minAgeSecs * 1000)
  const records = await knex('old_chunks')
    .whereNull('deleted_at')
    .orWhere('deleted_at', '<', maxDeletedAt)
    .orderBy('chunk_id')
    .limit(count)
  return records.map((oldChunk: { doc_id: number; chunk_id: number }) => ({
    projectId: oldChunk.doc_id.toString(),
    chunkId: oldChunk.chunk_id.toString(),
  }))
}

/**
 * Delete a batch of old chunks from the database
 */
export async function deleteOldChunks(chunkIds: string[]): Promise<void> {
  await knex('old_chunks')
    .whereIn(
      'chunk_id',
      chunkIds.map(id => parseInt(id, 10))
    )
    .del()
}

/**
 * Generate a new project id
 */
export async function generateProjectId(): Promise<string> {
  const record = await knex.first(
    knex.raw("nextval('docs_id_seq'::regclass)::integer as doc_id")
  )
  return record.doc_id.toString()
}

export async function resolveHistoryIdToMongoProjectId(
  projectId: string
): Promise<string> {
  return await lookupMongoProjectIdFromHistoryId(parseInt(projectId, 10))
}

export async function markProjectAsUpdated(
  projectId: string,
  lastUpdated: Date,
  lastUpdatedBy: string | null
): Promise<void> {
  await markMongoProjectAsUpdated(
    // The history id in Mongo is an integer for Postgres projects
    parseInt(projectId, 10),
    lastUpdated,
    lastUpdatedBy
  )
}
