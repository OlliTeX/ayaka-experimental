import path from 'node:path'
import type ZipStream from 'zip-stream'
import type { Readable } from 'node:stream'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import {
  chunksBucket,
  backupPersistor,
  projectBlobsBucket,
  globalBlobsBucket as backupGlobalBlobsBucket,
} from './backupPersistor.ts'
import * as core from '@overleaf/editor-core'
import { Chunk, History } from '@overleaf/editor-core'
import {
  GLOBAL_BLOBS,
  makeProjectKey,
  getStringLengthOfFile,
  makeGlobalKey,
} from './blob_store/index.ts'
import * as streams from './streams.ts'
import objectPersistor from '@overleaf/object-persistor'
import OError from '@overleaf/o-error'
import * as chunkStore from './chunk_store/index.ts'
import logger from '@overleaf/logger'
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import withTmpDir from '../../api/controllers/with_tmp_dir.ts'
import { loadChunk } from './backupVerifier.ts'
import globalBlobPersistor from './persistor.ts'
import Settings from '@overleaf/settings'
import { NoKEKMatchedError } from '@overleaf/object-persistor/src/Errors.js'
import type { CachedPerProjectEncryptedS3Persistor } from '@overleaf/object-persistor/src/PerProjectEncryptedS3Persistor.js'

/** The part of zip-stream's archive that is used here; zip-stream ships no types */
type AddChunkOptions = {
  prefix?: string
  useBackupGlobalBlobs?: boolean
  verbose?: boolean
}

const globalBlobsBucket = Settings.blobStore.globalBucket

class BackupBlobStore extends core.BlobStoreBase {
  historyId: string
  tmp: string
  blobs: Map<string, core.Blob>
  persistor: CachedPerProjectEncryptedS3Persistor
  useBackupGlobalBlobs: boolean

  constructor(
    historyId: string,
    tmp: string,
    persistor: CachedPerProjectEncryptedS3Persistor,
    useBackupGlobalBlobs: boolean
  ) {
    super()
    this.historyId = historyId
    this.tmp = tmp
    this.blobs = new Map()
    this.persistor = persistor
    this.useBackupGlobalBlobs = useBackupGlobalBlobs
  }

  async getObject<T>(hash: string): Promise<T> {
    try {
      return await super.getObject<T>(hash)
    } catch (err) {
      logger.warn({ err, hash }, 'Failed to fetch chunk blob')
      throw err
    }
  }

  async fetchBlobs(hashes: Set<string>): Promise<void> {
    for await (const hash of hashes) {
      if (this.blobs.has(hash)) return
      const path = `${this.tmp}/${hash}`
      let blob: core.Blob
      let blobStream: NodeJS.ReadableStream
      if (GLOBAL_BLOBS.has(hash)) {
        try {
          const blobData = await this.fetchGlobalBlob(hash)
          await pipeline(blobData.stream, fs.createWriteStream(path))
          blob = blobData.blob
        } catch (err) {
          logger.warn({ hash, err }, 'Failed to fetch global blob')
          continue
        }
      } else {
        try {
          blobStream = await fetchBlob(this.historyId, hash, this.persistor)
          await pipeline(blobStream, fs.createWriteStream(path))
          blob = await this.makeBlob(hash, path)
        } catch (err) {
          logger.warn({ err, hash }, 'Failed to fetch chunk blob')
          continue
        }
      }

      this.blobs.set(hash, blob)
    }
  }

  async fetchGlobalBlob(
    hash: string
  ): Promise<{ blob: core.Blob; stream: NodeJS.ReadableStream }> {
    const globalBlob = GLOBAL_BLOBS.get(hash)
    if (!globalBlob) {
      throw new Error('blob does not exist or is not a global blob')
    }
    let stream

    const key = makeGlobalKey(hash)

    if (this.useBackupGlobalBlobs) {
      stream = await this.persistor.getObjectStream(
        backupGlobalBlobsBucket,
        key
      )
    } else {
      stream = await globalBlobPersistor.getObjectStream(globalBlobsBucket, key)
    }
    return { blob: globalBlob.blob, stream }
  }

  async makeBlob(hash: string, pathname: string): Promise<core.Blob> {
    const stat = await fs.promises.stat(pathname)
    const byteLength = stat.size
    const stringLength = await getStringLengthOfFile(byteLength, pathname)
    if (stringLength) {
      return new core.Blob(hash, byteLength, stringLength)
    }
    return new core.Blob(hash, byteLength)
  }

  async fetchString(hash: string): Promise<string> {
    return (await this.fetchBytes(hash)).toString()
  }

  async fetchBytes(hash: string): Promise<Buffer> {
    return await streams.readStreamToBuffer(await this.getStream(hash))
  }

  async getStream(hash: string): Promise<fs.ReadStream> {
    return fs.createReadStream(this.getBlobPathname(hash))
  }

  async getBlob(hash: string): Promise<core.Blob | undefined> {
    return this.blobs.get(hash)
  }

  getBlobPathname(hash: string): string {
    return path.join(this.tmp, hash)
  }
}

/**
 * Promisified wrapper for ZipStream's entry method.
 */
function addEntry(
  archive: ZipStream,
  source: Parameters<ZipStream['entry']>[0],
  data: { name: string }
): Promise<void> {
  return new Promise((resolve, reject) => {
    archive.entry(source, data, err => {
      if (err) reject(err)
      else resolve()
    })
  })
}

async function getProjectPersistor(
  historyId: string
): Promise<CachedPerProjectEncryptedS3Persistor> {
  try {
    return await backupPersistor.forProjectRO(
      projectBlobsBucket,
      makeProjectKey(historyId, '')
    )
  } catch (error) {
    if (error instanceof NoKEKMatchedError) {
      logger.info({}, 'no kek matched')
    }
    throw new BackupPersistorError(
      'Failed to get project persistor',
      { historyId },
      error instanceof Error ? error : undefined
    )
  }
}

async function loadChunkByKey(
  persistor: CachedPerProjectEncryptedS3Persistor,
  key: string
): Promise<{ chunkData: unknown; buffer: Buffer }> {
  try {
    const buf = await streams.gunzipStreamToBuffer(
      await persistor.getObjectStream(chunksBucket, key)
    )
    // FIXME: parse the chunk JSON with zod instead of returning it untyped
    return { chunkData: JSON.parse(buf.toString('utf-8')), buffer: buf }
  } catch (err) {
    if (err instanceof objectPersistor.Errors.NotFoundError) {
      throw new Chunk.NotPersistedError('chunk not found')
    }
    if (err instanceof Error) {
      throw OError.tag(err, 'Failed to load chunk', { key })
    }
    throw err
  }
}

async function fetchBlob(
  historyId: string,
  hash: string,
  persistor: CachedPerProjectEncryptedS3Persistor
): Promise<NodeJS.ReadableStream> {
  const path = makeProjectKey(historyId, hash)
  return await persistor.getObjectStream(projectBlobsBucket, path, {
    autoGunzip: true,
  })
}

async function addChunkToArchive(
  history: History,
  archive: ZipStream,
  projectCache: CachedPerProjectEncryptedS3Persistor,
  historyId: string,
  {
    prefix = '',
    useBackupGlobalBlobs = false,
    verbose = false,
  }: AddChunkOptions = {}
): Promise<void> {
  const chunkBlobs = new Set<string>()
  history.findBlobHashes(chunkBlobs)

  await withTmpDir('recovery-blob-', async tmpDir => {
    const blobStore = new BackupBlobStore(
      historyId,
      tmpDir,
      projectCache,
      useBackupGlobalBlobs
    )
    await blobStore.fetchBlobs(chunkBlobs)

    await history.loadFiles('lazy', blobStore)

    const snapshot = history.getSnapshot()
    snapshot.applyAll(history.getChanges())

    const filePaths = snapshot.getFilePathnames()

    if (filePaths.length === 0) {
      logger.warn(
        { historyId, projectVersion: snapshot.projectVersion },
        'No files found in snapshot backup'
      )
    }
    for (const filePath of filePaths) {
      const file = snapshot.getFile(filePath)
      if (!file) {
        logger.error({ filePath }, 'File not found in snapshot')
        continue
      }

      try {
        await file.load('eager', blobStore)
      } catch (err) {
        logger.error(
          { filePath, err },
          'Failed to load file from snapshot, skipping'
        )
        continue
      }

      const hash = file.getHash()

      let content: string | fs.ReadStream | null | undefined = file.getContent({
        filterTrackedDeletes: true,
      })

      if (content === null) {
        if (!hash) {
          logger.error({ filePath }, 'File does not have a hash')
          continue
        }
        const blob = await blobStore.getBlob(hash)
        if (!blob) {
          logger.error({ filePath }, 'Blob not found in blob store')
          continue
        }
        content = await blobStore.getStream(hash)
      }
      if (content == null) {
        logger.error({ filePath }, 'File content is empty')
        continue
      }
      await addEntry(archive, content, {
        name: `${prefix}${filePath}`,
      })
      if (verbose) {
        logger.info({ filePath: `${prefix}${filePath}` }, 'added to archive')
      }
    }
  })
}

async function findStartVersionOfLatestChunk(
  historyId: string
): Promise<number> {
  const backend = chunkStore.getBackend(historyId)
  const chunk = await backend.getLatestChunk(historyId, { readOnly: true })
  if (!chunk) {
    throw new Error('Latest chunk could not be loaded')
  }
  return chunk.startVersion
}

/**
 * Restore a project from the latest snapshot
 *
 * There is an assumption that the database backup
 * has been restored.
 */
export async function archiveLatestChunk<Archive extends ZipStream>(
  archive: Archive,
  historyId: string,
  useBackupGlobalBlobs: boolean = false,
  verbose: boolean = false
): Promise<Archive> {
  logger.info({ historyId, useBackupGlobalBlobs }, 'Archiving latest chunk')

  const projectCache = await getProjectPersistor(historyId)

  const startVersion = await findStartVersionOfLatestChunk(historyId)

  const backedUpChunkRaw = await loadChunk(
    historyId,
    startVersion,
    projectCache
  )

  const backedUpChunk = History.fromRaw(backedUpChunkRaw)

  await addChunkToArchive(backedUpChunk, archive, projectCache, historyId, {
    useBackupGlobalBlobs,
    verbose,
  })

  return archive
}

/**
 * Fetches all raw blobs from the project and adds
 * them to the archive.
 */
async function addRawBlobsToArchive(
  historyId: string,
  archive: ZipStream,
  projectCache: CachedPerProjectEncryptedS3Persistor,
  verbose: boolean = false
): Promise<void> {
  const blobKeys = await projectCache.listDirectoryKeys(
    projectBlobsBucket,
    projectKey.format(historyId)
  )
  for (const key of blobKeys) {
    try {
      const stream = await projectCache.getObjectStream(
        projectBlobsBucket,
        key,
        { autoGunzip: true }
      )
      const entryName = path.join(historyId, 'blobs', key)
      // FIXME: align object-persistor's declared getObjectStream() stream type with addEntry instead of casting
      await addEntry(archive, stream as Readable, {
        name: entryName,
      })
      if (verbose) {
        logger.info({ entryName }, 'added to archive')
      }
    } catch (err) {
      logger.warn({ err, path: key }, 'Failed to append blob to archive')
    }
  }
}

/**
 * Download raw files from the backup.
 *
 * This can work without the database being backed up.
 *
 * It will split the project into chunks per directory
 * and download the blobs alongside the chunk.
 */
export async function archiveRawProject(
  archive: ZipStream,
  historyId: string,
  useBackupGlobalBlobs: boolean = false,
  verbose: boolean = false
): Promise<void> {
  const projectCache = await getProjectPersistor(historyId)

  const chunkKeys = await projectCache.listDirectoryKeys(
    chunksBucket,
    projectKey.format(historyId)
  )

  if (chunkKeys.length === 0) {
    throw new Error('No chunks found')
  }

  for (const key of chunkKeys) {
    const chunkId = key.split('/').pop()
    logger.debug({ chunkId, key }, 'Processing chunk')

    const { buffer } = await loadChunkByKey(projectCache, key)

    const entryName = `${historyId}/chunks/${chunkId}/chunk.json`
    await addEntry(archive, buffer, {
      name: entryName,
    })
    if (verbose) {
      logger.info({ entryName }, 'added to archive')
    }
  }
  await addRawBlobsToArchive(historyId, archive, projectCache, verbose)
}

export class BackupPersistorError extends OError {}
