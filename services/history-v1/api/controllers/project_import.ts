// @ts-check

import type { Request, Response, NextFunction } from 'express'
import Settings from '@overleaf/settings'

import { expressify } from '@overleaf/promise-utils'
import HTTPStatus from 'http-status'
import * as core from '@overleaf/editor-core'
import type {
  BlobStore as CoreBlobStore,
  ReadonlyBlobStore,
} from '@overleaf/editor-core/lib/types.js'
const Change = core.Change
const Chunk = core.Chunk
const File = core.File
const FileMap = core.FileMap
const Origin = core.Origin
const Snapshot = core.Snapshot
const TextOperation = core.TextOperation

import logger from '@overleaf/logger'
import OError from '@overleaf/o-error'
import * as storage from '../../storage/index.ts'
const BatchBlobStore = storage.BatchBlobStore
const BlobStore = storage.BlobStore
const chunkStore = storage.chunkStore
const HashCheckBlobStore = storage.HashCheckBlobStore
const commitChanges = storage.commitChanges
const persistBuffer = storage.persistBuffer
const buildSetContentChange = storage.buildSetContentChange
const InvalidChangeError = storage.InvalidChangeError
const applyChangeToHistory = storage.applyChange
const { announceAppliedChange } = storage.editorEvents
import { BaseVersionConflictError } from '../../storage/lib/chunk_store/errors.ts'
import {
  NotBufferBackedError,
  ResyncNeededError,
  TooManyRebaseAttemptsError,
} from '../../storage/lib/apply_change.ts'
import render from './render.ts'
import { parseReq } from '@overleaf/validation-tools'
import schemas from '../schema.ts'
import Rollout from '../app/rollout.ts'
import * as redisBackend from '../../storage/lib/chunk_store/redis.ts'
import { queueProjectReferencesIndex } from '../../storage/lib/project_references_index.ts'

const rollout = new Rollout(Settings)
rollout.report(logger) // display the rollout configuration in the logs

async function importSnapshot(req: Request, res: Response) {
  const { params, body } = parseReq(req, schemas.importSnapshot, {
    fallbackSchema: schemas.importSnapshotFallbackSchema,
  })
  const projectId = params.project_id
  let snapshot

  try {
    snapshot = Snapshot.fromRaw(body)
  } catch (err) {
    logger.warn({ err, projectId }, 'failed to import snapshot')
    return render.unprocessableEntity(res)
  }

  let historyId
  try {
    historyId = await chunkStore.initializeProject(projectId, snapshot)
  } catch (err) {
    if (err instanceof chunkStore.AlreadyInitialized) {
      logger.warn({ err, projectId }, 'already initialized')
      return render.conflict(res)
    } else {
      throw err
    }
  }

  res.status(HTTPStatus.OK).json({ projectId: historyId })
}

// Limits that force us to persist all of the changes.
function getPersistLimits() {
  const farFuture = new Date()
  farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
  return {
    maxChanges: 0,
    minChangeTimestamp: farFuture,
    maxChangeTimestamp: farFuture,
  }
}

async function importChanges(req: Request, res: Response, next: NextFunction) {
  const { params, query, body } = parseReq(req, schemas.importChanges, {
    fallbackSchema: schemas.importChangesFallbackSchema,
  })
  const projectId = params.project_id
  const endVersion = query.end_version
  const returnSnapshot = query.return_snapshot ?? 'none'

  let changes: core.Change[]

  try {
    changes = body.map(rawChange => Change.mustFromRaw(rawChange))
  } catch (err) {
    logger.warn({ err, projectId }, 'failed to parse changes')
    return render.unprocessableEntity(res)
  }

  const limits = getPersistLimits()

  const blobStore = new BlobStore(projectId)
  const batchBlobStore = new BatchBlobStore(blobStore)
  const hashCheckBlobStore = new HashCheckBlobStore(blobStore)

  async function loadFiles() {
    const blobHashes = new Set<string>()
    for (const change of changes) {
      // This populates the set blobHashes with blobs referred to in the change
      change.findBlobHashes(blobHashes)
    }

    await batchBlobStore.preload(Array.from(blobHashes))

    for (const change of changes) {
      // FIXME: fix editor-core's ReadonlyBlobStore parameter type so this store fits without a cast
      // lazy loading only calls getBlob, which editor-core's ReadonlyBlobStore parameter does not describe
      await change.loadFiles(
        'lazy',
        batchBlobStore as unknown as ReadonlyBlobStore
      )
    }
  }

  async function buildResultSnapshot(
    resultChunk: core.Chunk | null | undefined
  ) {
    const chunk =
      resultChunk ||
      (await chunkStore.loadLatest(projectId, { persistedOnly: true }))
    const snapshot = chunk.getSnapshot()
    snapshot.applyAll(chunk.getChanges())
    // FIXME: fix editor-core's BlobStore parameter type for store() so this store fits without a cast
    // store only calls putString/putObject, so HashCheckBlobStore needs no getBlob
    const rawSnapshot = await snapshot.store(
      hashCheckBlobStore as unknown as CoreBlobStore
    )
    return rawSnapshot
  }

  await loadFiles()

  let result
  try {
    const { historyBufferLevel, forcePersistBuffer } =
      rollout.getHistoryBufferLevelOptions(projectId)
    result = await commitChanges(projectId, changes, limits, endVersion, {
      historyBufferLevel,
      forcePersistBuffer,
    })
  } catch (err) {
    if (
      err instanceof Chunk.ConflictingEndVersion ||
      err instanceof TextOperation.UnprocessableError ||
      err instanceof File.NotEditableError ||
      err instanceof FileMap.PathnameError ||
      err instanceof Snapshot.EditMissingFileError ||
      err instanceof chunkStore.ChunkVersionConflictError ||
      err instanceof InvalidChangeError
    ) {
      // If we failed to apply operations, that's probably because they were
      // invalid.
      logger.warn({ err, projectId, endVersion }, 'changes rejected by history')
      return render.unprocessableEntity(res)
    } else if (err instanceof Chunk.NotFoundError) {
      logger.warn({ err, projectId }, 'chunk not found')
      return render.notFound(res)
    } else {
      throw err
    }
  }

  // Opt-in: project-history commits every change of every project not on
  // history-ot through here, which would flood the editor-events channel.
  if (query.projectId) {
    for (const [i, change] of changes.entries()) {
      // loadFiles above resolved the file data a client needs to apply these.
      await announceAppliedChange({
        projectId: query.projectId,
        baseVersion: endVersion + i,
        change: change.toRaw(),
      })
    }
    queueProjectReferencesIndex(query.projectId, changes)
  }

  if (returnSnapshot === 'none') {
    res.status(HTTPStatus.CREATED).json({
      // FIXME: check for a missing result instead of asserting it, e.g. result?.resyncNeeded ?? false
      resyncNeeded: result!.resyncNeeded,
    })
  } else {
    const rawSnapshot = await buildResultSnapshot(result && result.currentChunk)
    res.status(HTTPStatus.CREATED).json(rawSnapshot)
  }
}

/**
 * Apply one change submitted by an editor client, forwarded by real-time.
 *
 * Unlike importChanges this rebases rather than rejecting on a version conflict:
 * the client built its change against the version it last saw, and by the time it
 * arrives another client's change may have landed.
 */
async function applyChange(req: Request, res: Response) {
  const { params, body } = parseReq(req, schemas.applyChange)
  const historyId = params.project_id
  const { projectId, baseVersion } = body

  let change
  try {
    change = Change.mustFromRaw(body.change)
  } catch (err) {
    logger.warn({ err, historyId }, 'failed to parse change')
    return render.unprocessableEntity(res)
  }

  // No loadFiles here: queueChanges validates the change against a hollow
  // snapshot loaded from the project's own BlobStore, which is both the operation
  // check and the check that every blob referenced belongs to this project.
  let result
  try {
    result = await applyChangeToHistory(
      historyId,
      projectId,
      change,
      baseVersion,
      rollout.getHistoryBufferLevelOptions(historyId)
    )
  } catch (err) {
    if (
      err instanceof Chunk.ConflictingEndVersion ||
      err instanceof chunkStore.ChunkVersionConflictError ||
      err instanceof BaseVersionConflictError ||
      err instanceof ResyncNeededError ||
      err instanceof TooManyRebaseAttemptsError
    ) {
      logger.warn(
        { err, historyId, projectId, baseVersion },
        'history-ot change could not be applied at its base version'
      )
      return render.conflict(res)
    } else if (
      err instanceof TextOperation.UnprocessableError ||
      err instanceof File.NotEditableError ||
      err instanceof FileMap.PathnameError ||
      err instanceof Snapshot.EditMissingFileError ||
      err instanceof InvalidChangeError
    ) {
      logger.warn(
        { err, historyId, projectId },
        'history-ot change rejected by history'
      )
      return render.unprocessableEntity(res)
    } else if (err instanceof Chunk.NotFoundError) {
      logger.warn({ err, historyId }, 'chunk not found')
      return render.notFound(res)
    } else if (err instanceof NotBufferBackedError) {
      logger.error(
        { err, historyId, projectId },
        'history-ot change for a project that is not buffer backed'
      )
      return render.conflict(res)
    } else {
      throw err
    }
  }

  let writtenChange
  if (result.status === 'applied') {
    writtenChange = result.change.toRaw()
    // Announce only once the change is in history, so subscribers can treat
    // the channel as the project's change stream.
    await announceAppliedChange({
      projectId,
      baseVersion: result.baseVersion,
      change: writtenChange,
    })
    queueProjectReferencesIndex(projectId, [result.change])
  } else if (result.status === 'dedupe') {
    writtenChange = result.change.toRaw()
  }

  // 201 when a change was written, as importChanges does; 200 for a resend or
  // a change the rebase left empty. Callers branch on `status`.
  const { status, latestVersion } = result
  const httpStatus = status === 'applied' ? HTTPStatus.CREATED : HTTPStatus.OK
  // `change` is the change as written, after any rebase, so the caller reports
  // only what history kept rather than what the client sent. For a resend it
  // is the change the earlier attempt wrote.
  res.status(httpStatus).json({ status, latestVersion, change: writtenChange })
}

async function setContent(req: Request, res: Response) {
  const { params, body } = parseReq(req, schemas.setContent)
  const projectId = params.project_id
  const { pathname, source, userId, timestamp, metadata, trackChanges } = body
  const content = 'content' in body ? body.content : undefined
  const blobHash = 'blobHash' in body ? body.blobHash : undefined
  if (timestamp == null) {
    // The schema requires a timestamp; this narrows the type for the checker.
    return render.unprocessableEntity(res)
  }

  let result
  try {
    result = await buildSetContentChange(projectId, pathname, {
      content,
      blobHash,
      metadata,
      userId,
      timestamp,
      origin: new Origin(source),
      trackChanges,
    })
  } catch (err) {
    if (err instanceof storage.ContentTooLargeError) {
      return render.requestEntityTooLarge(res)
    } else if (err instanceof Chunk.NotFoundError) {
      logger.warn({ err, projectId }, 'chunk not found')
      return render.notFound(res)
    } else if (
      err instanceof storage.BlobNotFoundError ||
      err instanceof TextOperation.UnprocessableError ||
      err instanceof File.NotEditableError ||
      err instanceof FileMap.PathnameError ||
      err instanceof Snapshot.EditMissingFileError ||
      err instanceof InvalidChangeError ||
      (err instanceof OError &&
        err.message.startsWith('StringFileData.trackedChanges out of sync'))
    ) {
      logger.warn({ err, projectId, pathname }, 'set content rejected')
      return render.unprocessableEntity(res)
    } else {
      throw err
    }
  }

  const { change, baseVersion } = result
  res.status(HTTPStatus.OK).json({
    baseVersion,
    change: change ? change.toRaw() : null,
  })
}

async function flushChanges(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.flushChanges, {
    fallbackSchema: schemas.flushChangesFallbackSchema,
  })
  const projectId = params.project_id
  // Use the same limits importChanges, since these are passed to persistChanges
  const limits = {
    ...getPersistLimits(),
    autoResync: true,
  }
  try {
    await persistBuffer(projectId, limits)
    res.status(HTTPStatus.OK).end()
  } catch (err) {
    if (err instanceof Chunk.NotFoundError) {
      render.notFound(res)
    } else {
      throw err
    }
  }
}

async function expireProject(req: Request, res: Response, next: NextFunction) {
  const { params } = parseReq(req, schemas.expireProject, {
    fallbackSchema: schemas.expireProjectFallbackSchema,
  })
  const projectId = params.project_id
  await redisBackend.expireProject(projectId)
  res.status(HTTPStatus.OK).end()
}

export default {
  importSnapshot: expressify(importSnapshot),
  importChanges: expressify(importChanges),
  applyChange: expressify(applyChange),
  // Exposed so acceptance tests can set the buffer level per test, since the
  // rollout reads its configuration once at load.
  rollout,
  setContent: expressify(setContent),
  flushChanges: expressify(flushChanges),
  expireProject: expressify(expireProject),
}
