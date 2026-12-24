import { Blob } from '@overleaf/editor-core'
import assert from '../assert.ts'
import knex from '../knex.ts'

type BlobRow = {
  project_id?: number
  hash_bytes: Buffer
  byte_length: number
  string_length?: number
}

/**
 * Set up the initial data structures for a project
 */
export async function initialize(projectId: string): Promise<void> {
  // Nothing to do for Postgres
}

/**
 * Copy the data structures for a given project.
 */
export async function clone(
  sourceProjectId: string,
  targetProjectId: string
): Promise<string[]> {
  assert.postgresId(targetProjectId, 'bad target projectId')
  assert.postgresId(sourceProjectId, 'bad source projectId')

  const result = await knex.raw(
    `INSERT INTO project_blobs (
      project_id, hash_bytes, byte_length, string_length
    )
    SELECT ?, hash_bytes, byte_length, string_length
    FROM project_blobs
    WHERE project_id = ?
    RETURNING hash_bytes`,
    [parseInt(targetProjectId, 10), parseInt(sourceProjectId, 10)]
  )
  const blobHashes: string[] = []
  for (const row of result.rows) {
    blobHashes.push(row.hash_bytes.toString('hex'))
  }
  return blobHashes
}

/**
 * Return blob metadata for the given project and hash
 */
export async function findBlob(
  projectId: string,
  hash: string
): Promise<Blob | undefined> {
  assert.postgresId(projectId, 'bad projectId')
  const projectIdNumber = parseInt(projectId, 10)
  assert.blobHash(hash, 'bad hash')

  const binaryHash = hashToBuffer(hash)
  const record = await knex('project_blobs')
    .select('hash_bytes', 'byte_length', 'string_length')
    .where({
      project_id: projectIdNumber,
      hash_bytes: binaryHash,
    })
    .first()
  return recordToBlob(record)
}

/**
 * Read multiple blob metadata records by hexadecimal hashes.
 *
 * @param hashes - hexadecimal SHA-1 hashes
 * @return no guarantee on order
 */
export async function findBlobs(
  projectId: string,
  hashes: string[]
): Promise<Blob[]> {
  assert.postgresId(projectId, 'bad projectId')
  const projectIdNumber = parseInt(projectId, 10)
  assert.array(hashes, 'bad hashes: not array')
  hashes.forEach(function (hash) {
    assert.blobHash(hash, 'bad hash')
  })

  const binaryHashes = hashes.map(hash => hashToBuffer(hash))

  const records = await knex('project_blobs')
    .select('hash_bytes', 'byte_length', 'string_length')
    .where('project_id', projectIdNumber)
    .whereIn('hash_bytes', binaryHashes)

  const blobs = records.map(record => recordToBlob(record))
  return blobs
}

/**
 * Return metadata for all blobs in the given project
 */
export async function getProjectBlobs(projectId: string): Promise<Blob[]> {
  assert.postgresId(projectId, 'bad projectId')
  const projectIdNumber = parseInt(projectId, 10)

  const records = await knex('project_blobs')
    .select('hash_bytes', 'byte_length', 'string_length')
    .where({
      project_id: projectIdNumber,
    })

  const blobs = records.map(record => recordToBlob(record))
  return blobs
}

/**
 * Return metadata for all blobs in the given projects
 */
export async function getProjectBlobsBatch(
  projectIds: number[]
): Promise<{ nBlobs: number; blobs: Map<number, Blob[]> }> {
  for (const projectId of projectIds) {
    assert.integer(projectId, 'bad projectId')
  }
  let nBlobs = 0
  const blobs = new Map<number, Blob[]>()
  if (projectIds.length === 0) return { nBlobs, blobs }

  const cursor = knex('project_blobs')
    .select('project_id', 'hash_bytes', 'byte_length', 'string_length')
    .whereIn('project_id', projectIds)
    .stream()
  for await (const record of cursor) {
    const found = blobs.get(record.project_id)
    if (found) {
      found.push(recordToBlob(record))
    } else {
      blobs.set(record.project_id, [recordToBlob(record)])
    }
    nBlobs++
  }
  return { nBlobs, blobs }
}

/**
 * Add a blob's metadata to the blobs table after it has been uploaded.
 */
export async function insertBlob(projectId: string, blob: Blob): Promise<void> {
  assert.postgresId(projectId, 'bad projectId')
  const projectIdNumber = parseInt(projectId, 10)

  await knex('project_blobs')
    .insert(blobToRecord(projectIdNumber, blob))
    .onConflict(['project_id', 'hash_bytes'])
    .ignore()
}

/**
 * Deletes all blobs for a given project
 */
export async function deleteBlobs(projectId: string): Promise<void> {
  assert.postgresId(projectId, 'bad projectId')
  const projectIdNumber = parseInt(projectId, 10)

  await knex('project_blobs').where('project_id', projectIdNumber).delete()
}

function blobToRecord(projectId: number, blob: Blob): BlobRow {
  return {
    project_id: projectId,
    hash_bytes: hashToBuffer(blob.hash),
    byte_length: blob.getByteLength(),
    string_length: blob.getStringLength(),
  }
}

function recordToBlob(record: BlobRow): Blob
function recordToBlob(record: BlobRow | undefined): Blob | undefined
function recordToBlob(record: BlobRow | undefined): Blob | undefined {
  if (!record) return
  return new Blob(
    hashFromBuffer(record.hash_bytes),
    record.byte_length,
    record.string_length
  )
}

function hashToBuffer(hash: string): Buffer
function hashToBuffer(hash: string | undefined): Buffer | undefined
function hashToBuffer(hash: string | undefined): Buffer | undefined {
  if (!hash) return
  return Buffer.from(hash, 'hex')
}

function hashFromBuffer(buffer: Buffer): string
function hashFromBuffer(buffer: Buffer | undefined): string | undefined
function hashFromBuffer(buffer: Buffer | undefined): string | undefined {
  if (!buffer) return
  return buffer.toString('hex')
}
