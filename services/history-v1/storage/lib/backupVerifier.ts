import OError from '@overleaf/o-error'
import * as chunkStore from '../lib/chunk_store/index.ts'
import {
  backupPersistor,
  chunksBucket,
  projectBlobsBucket,
} from './backupPersistor.ts'
import { Blob, Chunk, History } from '@overleaf/editor-core'
import { BlobStore, GLOBAL_BLOBS, makeProjectKey } from './blob_store/index.ts'
import { blobHashFromStream } from '@overleaf/editor-core/lib/blob_utils.js'
import { NotFoundError } from '@overleaf/object-persistor/src/Errors.js'
import logger from '@overleaf/logger'
import path from 'node:path'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import * as streams from './streams.ts'
import objectPersistor from '@overleaf/object-persistor'
import { getEndDateForRPO } from '../../backupVerifier/utils.ts'
import type { CachedPerProjectEncryptedS3Persistor } from '@overleaf/object-persistor/src/PerProjectEncryptedS3Persistor.js'
import type { RawHistory } from '@overleaf/editor-core/lib/types.ts'

export async function verifyBlob(
  historyId: string,
  hash: string
): Promise<void> {
  return await verifyBlobs(historyId, [hash])
}

async function getProjectPersistor(
  historyId: string
): Promise<CachedPerProjectEncryptedS3Persistor> {
  try {
    return await backupPersistor.forProjectRO(
      projectBlobsBucket,
      makeProjectKey(historyId, '')
    )
  } catch (err) {
    if (err instanceof NotFoundError) {
      throw new BackupCorruptedError('dek does not exist', {}, err)
    }
    throw err
  }
}

export async function verifyBlobs(
  historyId: string,
  hashes: string[],
  projectCache?: CachedPerProjectEncryptedS3Persistor
): Promise<void> {
  if (hashes.length === 0) throw new Error('bug: empty hashes')

  if (!projectCache) {
    projectCache = await getProjectPersistor(historyId)
  }
  const blobStore = new BlobStore(historyId)
  for (const hash of hashes) {
    const path = makeProjectKey(historyId, hash)
    const blob = await blobStore.getBlob(hash)
    if (!blob) throw new Blob.NotFoundError(hash)
    let stream
    try {
      stream = await projectCache.getObjectStream(projectBlobsBucket, path, {
        autoGunzip: true,
      })
    } catch (err) {
      if (err instanceof NotFoundError) {
        throw new BackupCorruptedMissingBlobError('missing blob', {
          path,
          hash,
        })
      }
      throw err
    }
    const backupHash = await blobHashFromStream(blob.getByteLength(), stream)
    if (backupHash !== hash) {
      throw new BackupCorruptedInvalidBlobError(
        'hash mismatch for backed up blob',
        {
          path,
          hash,
          backupHash,
        }
      )
    }
  }
}

export async function verifyProjectWithErrorContext(
  historyId: string,
  endTimestamp: Date = getEndDateForRPO()
): Promise<void> {
  try {
    await verifyProject(historyId, endTimestamp)
  } catch (err) {
    // FIXME: check err instanceof Error instead of suppressing the type error
    // @ts-ignore err is Error instance
    throw OError.tag(err, 'verifyProject', { historyId, endTimestamp })
  }
}

export async function loadChunk(
  historyId: string,
  startVersion: number,
  backupPersistorForProject: CachedPerProjectEncryptedS3Persistor
): Promise<RawHistory> {
  const key = path.join(
    projectKey.format(historyId),
    projectKey.pad(startVersion)
  )
  try {
    const buf = await streams.gunzipStreamToBuffer(
      await backupPersistorForProject.getObjectStream(chunksBucket, key)
    )
    // FIXME: parse the chunk JSON with zod instead of returning it untyped
    return JSON.parse(buf.toString('utf-8'))
  } catch (err) {
    if (err instanceof objectPersistor.Errors.NotFoundError) {
      throw new Chunk.NotPersistedError(historyId)
    }
    if (err instanceof Error) {
      throw OError.tag(err, 'Failed to load chunk', { historyId, startVersion })
    }
    throw err
  }
}

export async function verifyProject(
  historyId: string,
  endTimestamp: Date
): Promise<void> {
  const backend = chunkStore.getBackend(historyId)
  const [first, last] = await Promise.all([
    backend.getChunkForVersion(historyId, 0),
    backend.getChunkForTimestamp(historyId, endTimestamp),
  ])

  const chunksRecordsToVerify = [
    {
      chunkId: first.id,
      chunkLabel: 'first',
      ...first,
    },
  ]
  if (first.startVersion !== last.startVersion) {
    chunksRecordsToVerify.push({
      chunkId: last.id,
      chunkLabel: 'last before RPO',
      ...last,
    })
  }

  const projectCache = await getProjectPersistor(historyId)
  const chunks = await Promise.all(
    chunksRecordsToVerify.map(async chunk => {
      try {
        const chunkContents = await loadChunk(
          historyId,
          chunk.startVersion,
          projectCache
        )
        // filter the raw changes to only those that are <= endTimestamp
        // to simulate the state of the project at endTimestamp
        chunkContents.changes = chunkContents.changes.filter(
          change => new Date(change.timestamp) <= endTimestamp
        )
        return History.fromRaw(chunkContents)
      } catch (err) {
        if (err instanceof Chunk.NotPersistedError) {
          throw new BackupRPOViolationChunkNotBackedUpError(
            'BackupRPOviolation: chunk not backed up',
            chunk
          )
        }
        throw err
      }
    })
  )
  const seenBlobs = new Set<string>()
  const blobsToVerify: string[] = []
  for (const chunk of chunks) {
    const chunkBlobs = new Set<string>()
    chunk.findBlobHashes(chunkBlobs)
    let hasAddedBlobFromThisChunk = false
    for (const blobHash of chunkBlobs) {
      if (seenBlobs.has(blobHash)) continue // old blob
      if (GLOBAL_BLOBS.has(blobHash)) continue // global blob
      seenBlobs.add(blobHash)
      if (!hasAddedBlobFromThisChunk) {
        blobsToVerify.push(blobHash)
        hasAddedBlobFromThisChunk = true
      }
    }
  }
  if (blobsToVerify.length === 0) {
    logger.debug(
      {
        historyId,
        chunksRecordsToVerify: chunksRecordsToVerify.map(c => c.chunkId),
      },
      'chunks contain no blobs to verify'
    )
    return
  }
  await verifyBlobs(historyId, blobsToVerify, projectCache)
}

export class BackupCorruptedError extends OError {}
export class BackupRPOViolationError extends OError {}
export class BackupCorruptedMissingBlobError extends BackupCorruptedError {}
export class BackupCorruptedInvalidBlobError extends BackupCorruptedError {}
export class BackupRPOViolationChunkNotBackedUpError extends OError {}
