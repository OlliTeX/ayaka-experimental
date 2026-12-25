import { backupPersistor, projectBlobsBucket } from './backupPersistor.ts'
import { GLOBAL_BLOBS, makeProjectKey, BlobStore } from './blob_store/index.ts'
import Stream from 'node:stream'
import fs from 'node:fs'
import assert from './assert.ts'
import { backedUpBlobs, projects } from './mongodb.ts'
import { Binary, ObjectId } from 'mongodb'
import logger from '@overleaf/logger'
import { AlreadyWrittenError } from '@overleaf/object-persistor/src/Errors.js'
import metrics from '@overleaf/metrics'
import zLib from 'node:zlib'
import Path from 'node:path'
import type { Blob } from '@overleaf/editor-core'
import type { CachedPerProjectEncryptedS3Persistor } from '@overleaf/object-persistor/src/PerProjectEncryptedS3Persistor.js'

const HIGHWATER_MARK = 1024 * 1024

/**
 * Increment a metric to record the outcome of a backup operation.
 */
function recordBackupConclusion(
  status: 'success' | 'failure' | 'skipped',
  reason: 'global' | 'already_backed_up' | 'none' = 'none'
): void {
  metrics.inc('blob_backed_up', 1, { status, reason })
}

/**
 * Downloads a blob to a specified directory
 *
 * @param historyId - The history ID of the project the blob belongs to
 * @param blob - The blob to download
 * @param tmpDir - The directory path where the blob will be downloaded
 * @returns The full path where the blob was downloaded
 */
export async function downloadBlobToDir(
  historyId: string,
  blob: Blob,
  tmpDir: string
): Promise<string> {
  const blobStore = new BlobStore(historyId)
  const blobHash = blob.getHash()
  const src = await blobStore.getStream(blobHash)
  const filePath = Path.join(tmpDir, `${historyId}-${blobHash}`)
  try {
    const dst = fs.createWriteStream(filePath, {
      highWaterMark: HIGHWATER_MARK,
      flags: 'wx',
    })
    await Stream.promises.pipeline(src, dst)
    return filePath
  } catch (error) {
    try {
      await fs.promises.unlink(filePath)
    } catch { /* ignored */ }
    throw error
  }
}

/**
 * Performs the actual upload of the blob to the backup storage.
 *
 * @param historyId - The history ID of the project the blob belongs to
 * @param blob - The blob being uploaded
 * @param path - The path to the file to upload (should have been stored on disk already)
 */
export async function uploadBlobToBackup(
  historyId: string,
  blob: Blob,
  path: string,
  persistor: CachedPerProjectEncryptedS3Persistor
): Promise<void> {
  const filePathCompressed = path + '.gz'
  let backupSource: string | undefined
  let contentEncoding: string | undefined
  let size: number | undefined
  const timer = setTimeout(function () {
    logger.warn(
      { historyId, blob, path, size },
      'blob upload still active after 1 minute'
    )
  }, 60 * 1000)
  try {
    if (blob.getStringLength()) {
      backupSource = filePathCompressed
      contentEncoding = 'gzip'
      size = 0
      await Stream.promises.pipeline(
        fs.createReadStream(path, { highWaterMark: HIGHWATER_MARK }),
        zLib.createGzip(),
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            // FIXME: initialise size to 0 at the start of the function instead of asserting it here
            size! += chunk.byteLength
            yield chunk
          }
        },
        fs.createWriteStream(filePathCompressed, {
          highWaterMark: HIGHWATER_MARK,
        })
      )
    } else {
      backupSource = path
      size = blob.getByteLength()
    }
    const key = makeProjectKey(historyId, blob.getHash())
    await persistor.sendStream(
      projectBlobsBucket,
      key,
      fs.createReadStream(backupSource, { highWaterMark: HIGHWATER_MARK }),
      {
        contentEncoding,
        contentType: 'application/octet-stream',
        contentLength: size,
        ifNoneMatch: '*',
      }
    )
  } finally {
    clearTimeout(timer)
    if (backupSource === filePathCompressed) {
      try {
        await fs.promises.rm(filePathCompressed, { force: true })
      } catch { /* ignored */ }
    }
  }
}

/**
 * Converts a legacy (postgres) historyId to a mongo projectId
 *
 * @private
 */
async function _convertLegacyHistoryIdToProjectId(
  historyId: string
): Promise<string> {
  const project = await projects.findOne(
    { 'overleaf.history.id': parseInt(historyId) },
    { projection: { _id: 1 } }
  )

  if (!project?._id) {
    throw new Error('Did not find project for history id')
  }

  return project?._id?.toString()
}

/**
 * Records that a blob was backed up for a project.
 *
 * @param projectId - projectId for a project (mongo format)
 */
export async function storeBlobBackup(
  projectId: string,
  hash: string
): Promise<void> {
  await backedUpBlobs.updateOne(
    { _id: new ObjectId(projectId) },
    { $addToSet: { blobs: new Binary(Buffer.from(hash, 'hex')) } },
    { upsert: true }
  )
}

/**
 * Determine whether a specific blob has been backed up in this project.
 *
 * @private
 */
export async function blobIsBackedUp(
  projectId: string,
  hash: string
): Promise<unknown> {
  const blobs = await backedUpBlobs.findOne(
    {
      _id: new ObjectId(projectId),
      blobs: new Binary(Buffer.from(hash, 'hex')),
    },
    { projection: { _id: 1 } }
  )
  return blobs?._id
}

/**
 * Back up a blob to the global storage and record that it was backed up.
 *
 * @param historyId - history ID for a project (can be postgres format or mongo format)
 * @param blob - The blob that is being backed up
 * @param tmpPath - The path to a temporary file storing the contents of the blob.
 * @param persistor - The persistor to use (optional)
 */
export async function backupBlob(
  historyId: string,
  blob: Blob,
  tmpPath: string,
  persistor?: CachedPerProjectEncryptedS3Persistor
): Promise<'global' | 'already-recorded' | 'already-written' | undefined> {
  const hash = blob.getHash()

  let projectId = historyId
  if (assert.POSTGRES_ID_REGEXP.test(historyId)) {
    projectId = await _convertLegacyHistoryIdToProjectId(historyId)
  }

  const globalBlob = GLOBAL_BLOBS.get(hash)

  if (globalBlob && !globalBlob.demoted) {
    recordBackupConclusion('skipped', 'global')
    logger.debug({ projectId, hash }, 'Blob is global - skipping backup')
    return 'global'
  }

  try {
    if (await blobIsBackedUp(projectId, hash)) {
      recordBackupConclusion('skipped', 'already_backed_up')
      logger.debug(
        { projectId, hash },
        'Blob already backed up - skipping backup'
      )
      return 'already-recorded'
    }
  } catch (error) {
    logger.warn({ error }, 'Failed to check if blob is backed up')
    // We'll try anyway - we'll catch the error if it was backed up
  }
  // If we weren't passed a persistor for this project, create one.
  // This will fetch the key from AWS, so it's prefereable to use
  // the same persistor for all blobs in a project where possible.
  if (!persistor) {
    logger.debug(
      { historyId, hash },
      'warning: persistor not passed to backupBlob'
    )
  }
  persistor ??= await backupPersistor.forProject(
    projectBlobsBucket,
    makeProjectKey(historyId, '')
  )
  try {
    logger.debug({ projectId, hash }, 'Starting blob backup')
    await uploadBlobToBackup(historyId, blob, tmpPath, persistor)
    await storeBlobBackup(projectId, hash)
    recordBackupConclusion('success')
  } catch (error) {
    if (error instanceof AlreadyWrittenError) {
      logger.debug({ error, projectId, hash }, 'Blob already backed up')
      // record that we backed it up already
      await storeBlobBackup(projectId, hash)
      recordBackupConclusion('failure', 'already_backed_up')
      // Blob already backed up so report success
      return 'already-written'
    }
    recordBackupConclusion('failure')
    logger.warn({ error, projectId, hash }, 'Failed to upload blob to backup')
    // Always throw an exception if the blob is not backed up
    throw error
  } finally {
    logger.debug({ projectId, hash }, 'Ended blob backup')
  }
}
