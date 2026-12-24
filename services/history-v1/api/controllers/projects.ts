import _ from 'lodash'
import type { Request, Response, NextFunction } from 'express'
import Path from 'node:path'
import Stream from 'node:stream'
import HTTPStatus from 'http-status'
import fs from 'node:fs'
import { promisify } from 'node:util'
import Settings from '@overleaf/settings'
import OError from '@overleaf/o-error'
import { expressify } from '@overleaf/promise-utils'
import { parseReq } from '@overleaf/validation-tools'
import logger from '@overleaf/logger'
import {
  Chunk,
  ChunkResponse,
  Blob,
  getDocUpdaterCompatibleRanges,
} from '@overleaf/editor-core'
import type { File, Snapshot } from '@overleaf/editor-core'
import type { BlobStore as CoreBlobStore } from '@overleaf/editor-core/lib/types.js'
import * as fileTypeDetector from '@overleaf/editor-core/lib/file_type_detector.js'
import { blobHashFromFile } from '@overleaf/editor-core/lib/blob_utils.js'

import {
  BlobStore,
  BatchBlobStore,
  chunkStore,
  historyStore,
  redisBuffer,
  HashCheckBlobStore,
  ProjectArchive,
  zipStore,
  persistBuffer,
} from '../../storage/index.ts'

import render from './render.ts'
import schemas from '../schema.ts'
import withTmpDir from './with_tmp_dir.ts'
import StreamSizeLimit from './stream_size_limit.ts'
import { getProjectBlobsBatch } from '../../storage/lib/blob_store/index.ts'
import assert from '../../storage/lib/assert.ts'
import { getChunkMetadataForVersion } from '../../storage/lib/chunk_store/index.ts'
import { VersionOutsideCurrentChunkError } from '../../storage/lib/chunk_store/errors.ts'
import { IncrementalResponse } from '@overleaf/stream-utils'

const pipeline = promisify(Stream.pipeline)

function getErrorCode(err: unknown) {
  return typeof err === 'object' && err !== null && 'code' in err
    ? err.code
    : undefined
}

const fileTypeDetectionConfig = {
  editableFilenames: Settings.editableFilenames,
  textExtensions: Settings.textExtensions,
  maxDocLength: Settings.max_doc_length,
}

async function initializeProject(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { body } = parseReq(req, schemas.initializeProject, {
    fallbackSchema: schemas.initializeProjectFallbackSchema,
  })
  let projectId = body?.projectId
  try {
    projectId = await chunkStore.initializeProject(projectId)
    res.status(HTTPStatus.OK).json({ projectId })
  } catch (err) {
    if (err instanceof chunkStore.AlreadyInitialized) {
      logger.warn({ err, projectId }, 'failed to initialize')
      render.conflict(res)
    } else {
      throw err
    }
  }
}

/**
 * Decide whether a cloned file should become a doc or a file entry.
 */
function classifyClonedFile(
  file: File,
  pathname: string,
  isLinked: boolean
): { isDoc: boolean; docLines?: string[] } {
  if (isLinked) return { isDoc: false }

  if (
    !fileTypeDetector.needsContent(
      pathname,
      file.getByteLength() ?? null,
      null,
      fileTypeDetectionConfig
    )
  ) {
    return { isDoc: false }
  }

  const fileContent = file.getContent({ filterTrackedDeletes: true })
  if (typeof fileContent !== 'string') {
    // File doesn't really appear to be a text file despite the extension
    return { isDoc: false }
  }

  const fileType = fileTypeDetector.detectBuffer(
    Buffer.from(fileContent),
    { pathname, existingType: null },
    fileTypeDetectionConfig
  )
  if (fileType.kind !== 'text') return { isDoc: false }

  return { isDoc: true, docLines: fileContent.split('\n') }
}

async function cloneProjectShallow(req: Request, res: Response) {
  const { body, params } = parseReq(req, schemas.cloneProjectShallow)

  const { targetProjectId, cloneRanges, userId, rootDocPathname } = body
  const { project_id: fromProjectId } = params

  let snapshot, storedFiles
  try {
    ;({ snapshot, storedFiles } = await chunkStore.cloneProjectShallow(
      fromProjectId,
      targetProjectId,
      cloneRanges,
      userId,
      rootDocPathname
    ))
  } catch (error) {
    if (error instanceof Chunk.NotFoundError) {
      return render.notFound(res)
    }
    throw error
  }
  const docEntries = []
  const fileEntries = []
  for (const pathname of snapshot.getFilePathnames()) {
    const path = Path.join('/', pathname)
    const file = snapshot.getFile(pathname)
    if (!file) continue
    const name = Path.basename(pathname)
    // Eager-loaded text files don't remember their own hash (file.getHash()
    // returns null for them); use the hash recorded when storing to the
    // target project's blobstore instead.
    const storedFile = storedFiles[pathname]
    const hash =
      storedFile && 'hash' in storedFile ? storedFile.hash : undefined

    const metadata = file.getMetadata()

    const isLinked =
      metadata != null && 'provider' in metadata && metadata.provider != null

    const { isDoc, docLines } = classifyClonedFile(file, pathname, isLinked)

    if (isDoc) {
      const ranges = cloneRanges
        ? getDocUpdaterCompatibleRanges(file)
        : undefined

      docEntries.push({
        name,
        path,
        docLines,
        ranges,
        hash,
      })
    } else {
      fileEntries.push({
        file: {
          name,
          hash,
          ...(!_.isEmpty(metadata) && { metadata }),
        },
        path,
      })
    }
  }
  res.json({ docEntries, fileEntries })
}

async function cloneProject(req: Request, res: Response) {
  const {
    body: { targetProjectId },
    params: { project_id: sourceProjectId },
  } = parseReq(req, schemas.cloneProject, {
    fallbackSchema: schemas.cloneProjectFallbackSchema,
  })

  const incrResp = new IncrementalResponse({
    res,
    timeout: 10 * 60_000 - 5_000,
    logger,
    label: 'clone history in history-v1',
    info: { targetProjectId, sourceProjectId },
  })
  const signal = incrResp.signal()

  try {
    try {
      // Use the same limits importChanges, since these are passed to persistChanges
      const farFuture = new Date()
      farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
      const limits = {
        maxChanges: 0,
        minChangeTimestamp: farFuture,
        maxChangeTimestamp: farFuture,
        autoResync: true,
      }
      incrResp.sendUpdate('flushing redis buffer: pending')
      await persistBuffer(sourceProjectId, limits)
      incrResp.sendUpdate('flushing redis buffer: done')
    } catch (err) {
      incrResp.sendUpdate('failed to flush redis buffer')
      logger.error(
        { err, targetProjectId, sourceProjectId },
        'failed to persist buffer during clone'
      )
    }

    await chunkStore.cloneProject(
      sourceProjectId,
      targetProjectId,
      (progress: string) => {
        if (signal.aborted) return
        incrResp.sendUpdate(progress)
      },
      signal
    )
    if (!signal.aborted) {
      incrResp.sendUpdate('cloning full project history data: done')
    }
  } catch (err) {
    incrResp.fail(err)
  } finally {
    incrResp.end()
  }
}

async function getLatestContent(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getLatestContent, {
    fallbackSchema: schemas.getLatestContentFallbackSchema,
  })
  const projectId = params.project_id
  const blobStore = new BlobStore(projectId)
  const chunk = await chunkStore.loadLatest(projectId)
  const snapshot = chunk.getSnapshot()
  snapshot.applyAll(chunk.getChanges())
  await snapshot.loadFiles('eager', blobStore)
  res.json(snapshot.toRaw())
}

async function getContentAtVersion(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getContentAtVersion, {
    fallbackSchema: schemas.getContentAtVersionFallbackSchema,
  })
  const projectId = params.project_id
  const version = params.version
  const blobStore = new BlobStore(projectId)
  const snapshot = await getSnapshotAtVersion(projectId, version)
  await snapshot.loadFiles('eager', blobStore)
  res.json(snapshot.toRaw())
}

async function getLatestHashedContent(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getLatestHashedContent, {
    fallbackSchema: schemas.getLatestHashedContentFallbackSchema,
  })
  const projectId = params.project_id
  const blobStore = new HashCheckBlobStore(new BlobStore(projectId))
  const chunk = await chunkStore.loadLatest(projectId)
  const snapshot = chunk.getSnapshot()
  snapshot.applyAll(chunk.getChanges())
  await snapshot.loadFiles('eager', blobStore)
  // FIXME: fix editor-core's BlobStore parameter type for store() so this store fits without a cast
  // store only calls putString/putObject, so HashCheckBlobStore needs no getBlob
  const rawSnapshot = await snapshot.store(
    blobStore as unknown as CoreBlobStore
  )
  res.json(rawSnapshot)
}

async function getLatestHistory(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getLatestHistory, {
    fallbackSchema: schemas.getLatestHistoryFallbackSchema,
  })
  const projectId = params.project_id
  try {
    const chunk = await chunkStore.loadLatest(projectId)
    const chunkResponse = new ChunkResponse(chunk)
    res.json(chunkResponse.toRaw())
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

async function getLatestHistoryRaw(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params, query } = parseReq(req, schemas.getLatestHistoryRaw, {
    fallbackSchema: schemas.getLatestHistoryRawFallbackSchema,
  })
  const projectId = params.project_id
  const readOnly = query.readOnly
  try {
    const { startVersion, endVersion, endTimestamp } =
      await chunkStore.getLatestChunkMetadata(projectId, { readOnly })
    res.json({
      startVersion,
      endVersion,
      endTimestamp,
    })
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

async function getHeadVersion(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.getHeadVersion)
  const projectId = params.project_id
  try {
    const version = await chunkStore.getHeadVersion(projectId)
    res.json({ version })
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

// Not chunkStore.loadLatest: it resolves every file in the chunk to serve it.
async function readLatestVersion(projectId: string) {
  const chunk = await chunkStore.getLatestChunkMetadata(projectId)
  const buffered = await redisBuffer.getNonPersistedChanges(
    projectId,
    chunk.endVersion
  )

  const lastBuffered = _.last(buffered)
  if (lastBuffered) {
    return {
      version: chunk.endVersion + buffered.length,
      timestamp: lastBuffered.getTimestamp().toISOString(),
      v2Authors: lastBuffered.getV2Authors(),
    }
  }

  const { changes } = await historyStore.loadRaw(projectId, chunk.id)
  const lastChange = _.last(changes)
  return {
    version: chunk.endVersion,
    timestamp: lastChange ? lastChange.timestamp : null,
    // ?? [] for chunks persisted before v2Authors existed.
    v2Authors: lastChange ? (lastChange.v2Authors ?? []) : null,
  }
}

async function getLatestVersion(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getLatestVersion)
  const projectId = params.project_id
  try {
    res.json(await readLatestVersion(projectId))
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

async function getHistory(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.getHistory, {
    fallbackSchema: schemas.getHistoryFallbackSchema,
  })
  const projectId = params.project_id
  const version = params.version
  try {
    const chunk = await chunkStore.loadAtVersion(projectId, version)
    const chunkResponse = new ChunkResponse(chunk)
    res.json(chunkResponse.toRaw())
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

async function getHistoryBefore(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.getHistoryBefore, {
    fallbackSchema: schemas.getHistoryBeforeFallbackSchema,
  })
  const projectId = params.project_id
  // FIXME: fix zz.datetime()'s inferred type in validation-tools instead of casting
  // zz.datetime() without allowNull/allowUndefined always yields a Date; its inferred type is wider
  const timestamp = params.timestamp as Date
  try {
    const chunk = await chunkStore.loadAtTimestamp(projectId, timestamp)
    const chunkResponse = new ChunkResponse(chunk)
    res.json(chunkResponse.toRaw())
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

/**
 * Get all changes since the beginning of history or since a given version
 */
async function getChanges(req: Request, res: Response, next: NextFunction) {
  const { params, query } = parseReq(req, schemas.getChanges, {
    fallbackSchema: schemas.getChangesFallbackSchema,
  })
  const projectId = params.project_id
  const sinceParam = query.since
  const since = sinceParam == null ? 0 : sinceParam

  if (since < 0) {
    // Negative values would cause an infinite loop
    return res.status(400).json({
      error: `Version out of bounds: ${since}`,
    })
  }

  try {
    const { changes, hasMore } = await chunkStore.getChangesSinceVersion(
      projectId,
      since
    )
    res.json({ changes: changes.map(change => change.toRaw()), hasMore })
  } catch (err) {
    if (err instanceof Chunk.VersionNotFoundError) {
      return res.status(400).json({
        error: `Version out of bounds: ${since}`,
      })
    }
    throw err
  }
}

async function getChangesInCurrentChunk(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params, query } = parseReq(req, schemas.getChangesInCurrentChunk)
  const projectId = params.project_id
  const since = query.since

  try {
    const changes = await chunkStore.getChangesInCurrentChunk(projectId, since)
    res.json({ changes: changes.map(change => change.toRaw()) })
  } catch (err) {
    if (err instanceof VersionOutsideCurrentChunkError) {
      return render.conflict(res, `Version not in current chunk: ${since}`)
    }
    if (err instanceof Chunk.VersionNotFoundError) {
      return render.badRequest(res, `Version out of bounds: ${since}`)
    }
    if (err instanceof Chunk.NotFoundError) {
      return render.notFound(res)
    }
    throw err
  }
}

async function getLatestZip(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.getLatestZip, {
    fallbackSchema: schemas.getLatestZipFallbackSchema,
  })
  const projectId = params.project_id
  const blobStore = new BlobStore(projectId)

  let snapshot
  try {
    const chunk = await chunkStore.loadLatest(projectId)
    snapshot = chunk.getSnapshot()
    snapshot.applyAll(chunk.getChanges())

    res.setHeader('X-History-Version', chunk.getEndVersion())
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      return render.notFound(res)
    } else {
      throw err
    }
  }

  await streamZip(snapshot, blobStore, res)
}

async function getZip(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.getZip, {
    fallbackSchema: schemas.getZipFallbackSchema,
  })
  const projectId = params.project_id
  const version = params.version
  const blobStore = new BlobStore(projectId)

  let snapshot
  try {
    snapshot = await getSnapshotAtVersion(projectId, version)
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      return render.notFound(res)
    } else {
      throw err
    }
  }

  await streamZip(snapshot, blobStore, res)
}

async function streamZip(
  snapshot: Snapshot,
  blobStore: BlobStore,
  res: Response
) {
  await withTmpDir('get-zip-', async tmpDir => {
    const tmpFilename = Path.join(tmpDir, 'project.zip')
    const zipTimeoutMs = Settings.zipStore.zipTimeoutMs
    const archive = new ProjectArchive(snapshot, zipTimeoutMs)
    await archive.writeZip(blobStore, tmpFilename)
    res.set('Content-Type', 'application/octet-stream')
    res.set('Content-Disposition', 'attachment; filename=project.zip')
    const stream = fs.createReadStream(tmpFilename)
    try {
      await pipeline(stream, res)
    } catch (err) {
      if (
        getErrorCode(err) === 'ERR_STREAM_PREMATURE_CLOSE' ||
        getErrorCode(err) === 'ERR_STREAM_UNABLE_TO_PIPE'
      ) {
        res.end()
      } else {
        throw err
      }
    }
  })
}

async function createZip(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.createZip, {
    fallbackSchema: schemas.createZipFallbackSchema,
  })
  const projectId = params.project_id
  const version = params.version
  try {
    const snapshot = await getSnapshotAtVersion(projectId, version)
    const zipUrl = await zipStore.getSignedUrl(projectId, version)
    // Do not await this; run it in the background.
    zipStore.storeZip(projectId, version, snapshot).catch(err => {
      logger.error({ err, projectId, version }, 'createZip: storeZip failed')
    })
    res.status(HTTPStatus.OK).json({ zipUrl })
  } catch (error) {
    if (error instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      next(error)
    }
  }
}

async function deleteProject(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.deleteProject, {
    fallbackSchema: schemas.deleteProjectFallbackSchema,
  })
  const projectId = params.project_id
  const blobStore = new BlobStore(projectId)

  await Promise.all([
    redisBuffer.hardDeleteProject(projectId),
    chunkStore.deleteProjectChunks(projectId),
    blobStore.deleteBlobs(),
  ])
  res.status(HTTPStatus.NO_CONTENT).send()
}

async function createProjectBlob(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params } = parseReq(req, schemas.createProjectBlob, {
    fallbackSchema: schemas.createProjectBlobFallbackSchema,
  })
  const projectId = params.project_id
  const expectedHash = params.hash
  const maxUploadSize = Settings.maxFileUploadSize

  await withTmpDir('blob-', async tmpDir => {
    const tmpPath = Path.join(tmpDir, 'content')
    const sizeLimit = new StreamSizeLimit(maxUploadSize)
    await pipeline(req, sizeLimit, fs.createWriteStream(tmpPath))
    if (sizeLimit.sizeLimitExceeded) {
      logger.warn(
        { projectId, expectedHash, maxUploadSize },
        'blob exceeds size threshold'
      )
      return render.requestEntityTooLarge(res)
    }
    const hash = await blobHashFromFile(tmpPath)
    if (hash !== expectedHash) {
      logger.warn({ projectId, hash, expectedHash }, 'Hash mismatch')
      return render.conflict(res, 'File hash mismatch')
    }

    const blobStore = new BlobStore(projectId)
    const newBlob = await blobStore.putFile(tmpPath)

    if (Settings.backupStore) {
      try {
        const { backupBlob } = await import('../../storage/lib/backupBlob.ts')
        await backupBlob(projectId, newBlob, tmpPath)
      } catch (error) {
        logger.warn({ error, projectId, hash }, 'Failed to backup blob')
      }
    }
    res.status(HTTPStatus.CREATED).end()
  })
}

async function headProjectBlob(req: Request, res: Response) {
  const { params } = parseReq(req, schemas.headProjectBlob, {
    fallbackSchema: schemas.headProjectBlobFallbackSchema,
  })
  const projectId = params.project_id
  const hash = params.hash

  const blobStore = new BlobStore(projectId)
  const blob = await blobStore.getBlob(hash)
  if (blob) {
    res.set('Content-Length', String(blob.getByteLength()))
    res.status(200).end()
  } else {
    res.status(404).end()
  }
}
// Support simple, singular ranges starting from zero only, up-to 2MB = 2_000_000, 7 digits
const RANGE_HEADER = /^bytes=(\d{1,7})-(\d{1,7})$/

function _getRangeOpts(
  header: string
): undefined | { start: number; end: number } {
  if (!header) return undefined
  const match = header.match(RANGE_HEADER)
  if (match) {
    const start = parseInt(match[1], 10)
    const end = parseInt(match[2], 10)
    return { start, end }
  }
  return undefined
}

async function getProjectBlob(req: Request, res: Response, next: NextFunction) {
  const { params, headers } = parseReq(req, schemas.getProjectBlob, {
    fallbackSchema: schemas.getProjectBlobFallbackSchema,
  })
  const projectId = params.project_id
  const hash = params.hash
  const rangeHeader = headers.range || ''
  const opts = _getRangeOpts(rangeHeader)

  const blobStore = new BlobStore(projectId)
  logger.debug({ projectId, hash }, 'getProjectBlob started')
  try {
    if (req.method === 'HEAD') {
      return await headProjectBlob(req, res)
    }

    let stream
    try {
      if (opts) {
        // This is a range request, so we need to set the appropriate headers
        // Browser caching only works if the total size is known, so we have
        // to fetch the blob metadata first.
        const metaData = await blobStore.getBlob(hash)
        if (metaData) {
          const blobLength = metaData.getByteLength()
          if (opts.start > opts.end || opts.start >= blobLength) {
            return res
              .status(416) // Requested Range Not Satisfiable
              .set('Content-Range', `bytes */${blobLength}`)
              .set('Content-Length', '0')
              .end()
          }
          // Valid range request
          const actualEnd = Math.min(opts.end, blobLength - 1)
          const returnedSize = actualEnd - opts.start + 1
          res.set('Content-Length', String(returnedSize))
          res.set(
            'Content-Range',
            `bytes ${opts.start}-${actualEnd}/${blobLength}`
          )
          res.status(206)
        }
      }
      stream = await blobStore.getStream(hash, opts)
    } catch (err) {
      if (err instanceof Blob.NotFoundError) {
        logger.warn({ projectId, hash }, 'Blob not found')
        return res.status(404).end()
      } else {
        throw err
      }
    }
    res.set('Content-Type', 'application/octet-stream')
    try {
      await pipeline(stream, res)
    } catch (err) {
      if (
        getErrorCode(err) === 'ERR_STREAM_PREMATURE_CLOSE' ||
        getErrorCode(err) === 'ERR_STREAM_UNABLE_TO_PIPE'
      ) {
        res.end()
      } else {
        throw OError.tag(err, 'error transferring stream', { projectId, hash })
      }
    }
  } finally {
    logger.debug({ projectId, hash }, 'getProjectBlob finished')
  }
}

async function copyProjectBlob(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const { params, query } = parseReq(req, schemas.copyProjectBlob, {
    fallbackSchema: schemas.copyProjectBlobFallbackSchema,
  })
  const sourceProjectId = query.copyFrom
  const targetProjectId = params.project_id
  const blobHash = params.hash
  // Check that blob exists in source project
  const sourceBlobStore = new BlobStore(sourceProjectId)
  const targetBlobStore = new BlobStore(targetProjectId)
  const [sourceBlob, targetBlob] = await Promise.all([
    sourceBlobStore.getBlob(blobHash),
    targetBlobStore.getBlob(blobHash),
  ])
  if (!sourceBlob) {
    logger.warn(
      { sourceProjectId, targetProjectId, blobHash },
      'missing source blob when copying across projects'
    )
    return render.notFound(res)
  }
  if (
    query.sizeLimit != null &&
    query.sizeLimit > 0 &&
    sourceBlob.getByteLength() > query.sizeLimit
  ) {
    return res.status(HTTPStatus.REQUEST_ENTITY_TOO_LARGE).json({
      size: sourceBlob.getByteLength(),
    })
  }
  // Exit early if the blob exists in the target project.
  // This will also catch global blobs, which always exist.
  if (targetBlob) {
    return res.status(HTTPStatus.NO_CONTENT).end()
  }
  // Otherwise, copy blob from source project to target project
  await sourceBlobStore.copyBlob(sourceBlob, targetProjectId)
  res.status(HTTPStatus.CREATED).end()
}

async function getSnapshotAtVersion(projectId: string, version: number) {
  const chunk = await chunkStore.loadAtVersion(projectId, version)
  const snapshot = chunk.getSnapshot()
  const changes = _.dropRight(
    chunk.getChanges(),
    chunk.getEndVersion() - version
  )

  if (changes.length > 0) {
    snapshot.applyAll(changes)
  } else {
    // There are no changes in this chunk; we need to look at the previous chunk
    // to get the snapshot's timestamp
    let chunkMetadata
    try {
      chunkMetadata = await getChunkMetadataForVersion(projectId, version)
    } catch (err) {
      if (err instanceof Chunk.VersionNotFoundError) {
        // The snapshot is the first snapshot of the first chunk, so we can't
        // find a timestamp. This shouldn't happen often. Ignore the error and
        // leave the timestamp empty.
      } else {
        throw err
      }
    }

    // FIXME: chunkMetadata is undefined when getChunkMetadataForVersion() throws VersionNotFoundError, and endTimestamp may be null; handle both or make setTimestamp() accept null
    snapshot.setTimestamp(chunkMetadata!.endTimestamp as Date)
  }

  return snapshot
}

function sumUpByteLength(blobs: Blob[]) {
  return blobs.reduce(
    (sum: number, blob: Blob) => sum + blob.getByteLength(),
    0
  )
}

async function getBlobStats(req: Request, res: Response) {
  const { params, body } = parseReq(req, schemas.getBlobStats, {
    fallbackSchema: schemas.getBlobStatsFallbackSchema,
  })
  const projectId = params.project_id
  const blobHashes = body.blobHashes || []
  for (const hash of blobHashes) {
    assert.blobHash(hash, 'bad hash')
  }
  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)
  await batchBlobStore.preload(Array.from(blobHashes))
  const blobs = Array.from(batchBlobStore.blobs.values()).filter(Boolean)
  const textBlobs = blobs.filter(b => b.getStringLength() !== null)
  const binaryBlobs = blobs.filter(b => b.getStringLength() === null)
  const textBlobBytes = sumUpByteLength(textBlobs)
  const binaryBlobBytes = sumUpByteLength(binaryBlobs)
  res.json({
    projectId,
    textBlobBytes,
    binaryBlobBytes,
    totalBytes: textBlobBytes + binaryBlobBytes,
    nTextBlobs: textBlobs.length,
    nBinaryBlobs: binaryBlobs.length,
  })
}

async function getProjectBlobsStats(req: Request, res: Response) {
  const { body } = parseReq(req, schemas.getProjectBlobsStats, {
    fallbackSchema: schemas.getProjectBlobsStatsFallbackSchema,
  })
  const projectIds = body.projectIds
  const { blobs } = await getProjectBlobsBatch(
    projectIds.map(id => {
      if (assert.POSTGRES_ID_REGEXP.test(id)) {
        return parseInt(id, 10)
      } else {
        return id
      }
    })
  )
  const sizes = []
  for (const projectId of projectIds) {
    const projectBlobs = blobs.get(projectId) || []
    const textBlobs = projectBlobs.filter(
      (b: Blob) => b.getStringLength() !== null
    )
    const binaryBlobs = projectBlobs.filter(
      (b: Blob) => b.getStringLength() === null
    )
    const textBlobBytes = sumUpByteLength(textBlobs)
    const binaryBlobBytes = sumUpByteLength(binaryBlobs)
    sizes.push({
      projectId,
      textBlobBytes,
      binaryBlobBytes,
      totalBytes: textBlobBytes + binaryBlobBytes,
      nTextBlobs: textBlobs.length,
      nBinaryBlobs: binaryBlobs.length,
    })
  }
  res.json(sizes)
}

async function clearOwnerHasDropboxCache(req: Request, res: Response) {
  const { body } = parseReq(req, schemas.clearOwnerHasDropboxCache)
  await redisBuffer.clearCachedOwnerHasDropbox(body.projectIds)
  res.status(HTTPStatus.NO_CONTENT).send()
}

export default {
  initializeProject: expressify(initializeProject),
  cloneProject: expressify(cloneProject),
  cloneProjectShallow: expressify(cloneProjectShallow),
  getLatestContent: expressify(getLatestContent),
  getContentAtVersion: expressify(getContentAtVersion),
  getLatestHashedContent: expressify(getLatestHashedContent),
  getLatestPersistedHistory: expressify(getLatestHistory),
  getLatestHistory: expressify(getLatestHistory),
  getLatestHistoryRaw: expressify(getLatestHistoryRaw),
  getLatestVersion: expressify(getLatestVersion),
  getHeadVersion: expressify(getHeadVersion),
  getHistory: expressify(getHistory),
  getHistoryBefore: expressify(getHistoryBefore),
  getChanges: expressify(getChanges),
  getChangesInCurrentChunk: expressify(getChangesInCurrentChunk),
  getLatestZip: expressify(getLatestZip),
  getZip: expressify(getZip),
  createZip: expressify(createZip),
  deleteProject: expressify(deleteProject),
  createProjectBlob: expressify(createProjectBlob),
  getProjectBlob: expressify(getProjectBlob),
  headProjectBlob: expressify(headProjectBlob),
  copyProjectBlob: expressify(copyProjectBlob),
  getBlobStats: expressify(getBlobStats),
  getProjectBlobsStats: expressify(getProjectBlobsStats),
  clearOwnerHasDropboxCache: expressify(clearOwnerHasDropboxCache),
}
