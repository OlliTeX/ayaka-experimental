// @ts-check

import { setTimeout } from 'node:timers/promises'
import { pipeline } from 'node:stream/promises'
import OError from '@overleaf/o-error'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'

import {
  fetchStream,
  fetchStreamWithResponse,
  fetchJson,
  fetchNothing,
  RequestFailedError,
  NO_TIMEOUT,
} from '@overleaf/fetch-utils'

import settings from '@overleaf/settings'
import { namesAnotherTrackedChangeAuthor } from '@overleaf/editor-core'
import * as CoreErrors from '@overleaf/editor-core/lib/errors.js'
import {
  VersionOutOfBoundsError,
  VersionOutsideCurrentChunkError,
} from '@overleaf/editor-core/lib/client'
/** @type {any} */
import SessionManager from '../Authentication/SessionManager.mjs'
import UserGetter from '../User/UserGetter.mjs'
/** @type {any} */
import ProjectGetter from '../Project/ProjectGetter.mjs'
import Errors from '../Errors/Errors.js'
/** @type {any} */
import HttpErrorHandler from '../Errors/HttpErrorHandler.mjs'
/** @type {any} */
import HistoryManager from './HistoryManager.mjs'
import { applyEditorChange, editorChangeSchema } from './EditorChange.mjs'
import { fileTreeIsInHistory } from './HistoryOTMigrationStages.mjs'
/** @type {any} */
import ProjectDetailsHandler from '../Project/ProjectDetailsHandler.mjs'
/** @type {any} */
import ProjectEntityUpdateHandler from '../Project/ProjectEntityUpdateHandler.mjs'
import TpdsUpdateSender from '../ThirdPartyDataStore/TpdsUpdateSender.mjs'
/** @type {any} */
import RestoreManager from './RestoreManager.mjs'
import * as HistoryRestoreManager from './HistoryRestoreManager.mjs'
import { prepareZipAttachment } from '../../infrastructure/Response.mjs'
import Features from '../../infrastructure/Features.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'
/** @type {any} */
import ProjectAuditLogHandler from '../Project/ProjectAuditLogHandler.mjs'

/**
 * @typedef {import('express').Request} Request
 * @typedef {import('express').Response} Response
 * @typedef {import('express').NextFunction} NextFunction
 */

// Number of seconds after which the browser should send a request to revalidate
// blobs
const REVALIDATE_BLOB_AFTER_SECONDS = 86400 // 1 day

// Number of seconds during which the browser can serve a stale response while
// revalidating
const STALE_WHILE_REVALIDATE_SECONDS = 365 * 86400 // 1 year

const MAX_HISTORY_ZIP_ATTEMPTS = 40

/**
 * @param {Request} req
 * @param {Response} res
 */
async function getBlob(req, res) {
  await requestBlob('GET', req, res)
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function headBlob(req, res) {
  await requestBlob('HEAD', req, res)
}

const requestBlobSchema = z.object({
  params: z.strictObject({
    project_id: zz.coercedObjectId(),
    hash: zz.hex().length(40),
  }),
  query: z.object({
    fallback: zz.coercedObjectId().optional(),
  }),
})

/**
 * @param {any} method
 * @param {Request} req
 * @param {Response} res
 */
async function requestBlob(method, req, res) {
  const { params } = parseReq(req, requestBlobSchema)
  const { project_id: projectId, hash } = params

  // Handle conditional GET request
  if (req.get('If-None-Match') === hash) {
    setBlobCacheHeaders(res, hash)
    return res.status(304).end()
  }

  const range = req.get('Range')
  let stream, contentLength, contentRange
  try {
    ;({ stream, contentLength, contentRange } =
      await HistoryManager.promises.requestBlobWithProjectId(
        projectId,
        hash,
        method,
        range
      ))
  } catch (/** @type {any} */ err) {
    if (err instanceof Errors.NotFoundError) return res.status(404).end()
    throw err
  }

  if (contentLength) res.setHeader('Content-Length', contentLength)
  if (contentRange) {
    res.setHeader('Content-Range', contentRange)
    res.status(206) // Partial Content
  }
  res.setHeader('Content-Type', 'application/octet-stream')
  setBlobCacheHeaders(res, hash)

  // Disable buffering in nginx
  res.setHeader('X-Accel-Buffering', 'no')

  try {
    await pipeline(stream, res)
  } catch (/** @type {any} */ err) {
    // If the downstream request is cancelled, we get an
    // ERR_STREAM_PREMATURE_CLOSE, ignore these "errors".
    if (!isPrematureClose(err)) {
      throw err
    }
  }
}

/**
 * @param {Response} res
 * @param {any} etag
 */
function setBlobCacheHeaders(res, etag) {
  // Blobs are immutable, so they can in principle be cached indefinitely. Here,
  // we ask the browser to cache them for some time, but then check back
  // regularly in case they changed (even though they shouldn't). This is a
  // precaution in case a bug makes us send bad data through that endpoint.
  res.set(
    'Cache-Control',
    `private, max-age=${REVALIDATE_BLOB_AFTER_SECONDS}, stale-while-revalidate=${STALE_WHILE_REVALIDATE_SECONDS}`
  )
  res.set('ETag', etag)
}

const proxyToHistoryApiSchema = z.object({
  // both project_id and Project_id are accepted for backwards compatibility
  params: z.strictObject({
    Project_id: zz.objectId().optional(),
    project_id: zz.objectId().optional(),
    doc_id: zz.objectId().optional(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const proxyToHistoryApiFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId().optional(),
    project_id: zz.objectId().optional(),
    doc_id: zz.objectId().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function proxyToHistoryApi(req, res, next) {
  parseReq(req, proxyToHistoryApiSchema, {
    fallbackSchema: proxyToHistoryApiFallbackSchema,
  })
  const userId = SessionManager.getLoggedInUserId(req.session)
  const url = settings.apis.project_history.url + req.url

  const abortController = new AbortController()
  const timeout = globalThis.setTimeout(() => abortController.abort(), 370_000) // based on the project-history timeout

  const { stream, response } = await fetchStreamWithResponse(url, {
    method: req.method,
    headers: { 'X-User-Id': userId },
    signal: abortController.signal,
  }).finally(() => clearTimeout(timeout))

  const contentType = response.headers.get('Content-Type')
  const contentLength = response.headers.get('Content-Length')
  if (contentType != null) {
    res.set('Content-Type', contentType)
  }
  if (contentLength != null) {
    res.set('Content-Length', contentLength)
  }

  try {
    await pipeline(stream, res)
  } catch (/** @type {any} */ err) {
    // If the downstream request is cancelled, we get an
    // ERR_STREAM_PREMATURE_CLOSE.
    if (!isPrematureClose(err)) {
      throw err
    }
  }
}

const proxyToHistoryApiAndInjectUserDetailsSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const proxyToHistoryApiAndInjectUserDetailsFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function proxyToHistoryApiAndInjectUserDetails(req, res, next) {
  parseReq(req, proxyToHistoryApiAndInjectUserDetailsSchema, {
    fallbackSchema: proxyToHistoryApiAndInjectUserDetailsFallbackSchema,
  })
  const userId = SessionManager.getLoggedInUserId(req.session)
  const url = settings.apis.project_history.url + req.url
  const body = await fetchJson(url, {
    method: req.method,
    headers: { 'X-User-Id': userId },
    signal: AbortSignal.timeout(370_000), // based on the project-history timeout
  })
  const data = await HistoryManager.promises.injectUserDetails(body)
  res.json(data)
}

const resyncProjectHistorySchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    historyRangesMigration: z.enum(['forwards', 'backwards']).optional(),
    resyncProjectStructureOnly: z.boolean().default(false),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const resyncProjectHistoryFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    historyRangesMigration: z.enum(['forwards', 'backwards']).optional(),
    resyncProjectStructureOnly: z.boolean().default(false),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function resyncProjectHistory(req, res, next) {
  // increase timeout to 6 minutes
  res.setTimeout(6 * 60 * 1000)
  const { params, body } = parseReq(req, resyncProjectHistorySchema, {
    fallbackSchema: resyncProjectHistoryFallbackSchema,
  })
  const projectId = params.Project_id
  const opts = {
    historyRangesMigration: body.historyRangesMigration,
    resyncProjectStructureOnly: body.resyncProjectStructureOnly,
  }

  try {
    await ProjectEntityUpdateHandler.promises.resyncProjectHistory(
      projectId,
      opts
    )
  } catch (/** @type {any} */ err) {
    if (err instanceof Errors.ProjectHistoryDisabledError) {
      return res.sendStatus(404)
    } else {
      throw err
    }
  }

  res.sendStatus(204)
}

const recordProjectModifiedSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    timestamp: z.number().int().min(0),
    fromVersion: z.number().int().min(0),
    toVersion: z.number().int().min(0),
    notify: z.boolean().optional(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 */
async function recordProjectModified(req, res) {
  const { params, body } = parseReq(req, recordProjectModifiedSchema)
  const projectId = params.Project_id

  if (body.notify !== false) {
    await Modules.promises.hooks.fire('projectModified', {
      projectId,
      timestamp: body.timestamp,
      fromVersion: body.fromVersion,
      toVersion: body.toVersion,
    })
  }

  const project = await ProjectGetter.promises.getProject(projectId, {
    'overleaf.history.otMigrationStage': 1,
  })
  if (project && fileTreeIsInHistory(project)) {
    await TpdsUpdateSender.promises.syncProject({ projectId })
  }

  res.sendStatus(204)
}

/**
 * @param {Request} req
 * @param {string} projectId
 * @param {string} userId
 * @param {object} info
 */
function _auditRestore(req, projectId, userId, info) {
  ProjectAuditLogHandler.addEntryIfManagedInBackground(
    projectId,
    'project-history-version-restored',
    userId,
    req.ip,
    info
  )
}

/**
 * Answer a restore that history refused, or could not be asked to make.
 *
 * @param {unknown} err
 * @param {Request} req
 * @param {Response} res
 * @param {string} projectId
 */
function _handleHistoryError(err, req, res, projectId) {
  if (
    err instanceof Errors.TooManyHistoryAttemptsError ||
    err instanceof Errors.ConflictingHistoryChangeError
  ) {
    return HttpErrorHandler.conflict(
      req,
      res,
      'project changed while restoring'
    )
  }
  // 422 rather than 413, as _uploadFileToHistory answers it: history refusing
  // content is the same answer whichever writer offered it.
  if (
    err instanceof Errors.FileTooLargeError ||
    err instanceof Errors.UnprocessableHistoryChangeError ||
    err instanceof CoreErrors.UnprocessableError ||
    err instanceof VersionOutOfBoundsError
  ) {
    return HttpErrorHandler.unprocessableEntity(
      req,
      res,
      'restore rejected by history'
    )
  }
  if (err instanceof Errors.NotFoundError) {
    return HttpErrorHandler.notFound(req, res)
  }
  throw OError.tag(
    /** @type {Error} */ (err),
    'failed to restore from history',
    {
      projectId,
    }
  )
}

const restoreFileFromV2Schema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  body: z.strictObject({
    version: z.number().int().min(0),
    pathname: zz.filepath(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const restoreFileFromV2FallbackSchema = z.object({
  params: z.object({
    project_id: zz.objectId(),
  }),
  body: z.object({
    version: z.number().int().min(0),
    pathname: zz.filepath(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function restoreFileFromV2(req, res, next) {
  const { params, body } = parseReq(req, restoreFileFromV2Schema, {
    fallbackSchema: restoreFileFromV2FallbackSchema,
  })
  const { project_id: projectId } = params
  const { version, pathname } = body
  const userId = SessionManager.getLoggedInUserId(req.session)

  const project = await ProjectGetter.promises.getProject(projectId, {
    overleaf: 1,
  })
  if (project && fileTreeIsInHistory(project)) {
    let restored
    try {
      restored = await HistoryRestoreManager.restoreFileInHistory(project, {
        version,
        pathname,
        userId,
      })
    } catch (err) {
      return _handleHistoryError(err, req, res, projectId)
    }
    _auditRestore(req, projectId, userId, {
      version,
      scope: 'file',
      pathname,
      restoredPathname: restored.pathname,
      historyVersion: restored.version,
    })
    return res.json({ path: restored.pathname, version: restored.version })
  }

  const entity = await RestoreManager.promises.restoreFileFromV2(
    userId,
    projectId,
    version,
    pathname
  )

  _auditRestore(req, projectId, userId, {
    version,
    scope: 'file',
    pathname,
    restoredEntityId: entity._id,
  })

  res.json({
    type: entity.type,
    id: entity._id,
  })
}

const revertFileSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  body: z.strictObject({
    version: z.number().int().min(0),
    pathname: zz.filepath(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const revertFileFallbackSchema = z.object({
  params: z.object({
    project_id: zz.objectId(),
  }),
  body: z.object({
    version: z.number().int().min(0),
    pathname: zz.filepath(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function revertFile(req, res, next) {
  const { params, body } = parseReq(req, revertFileSchema, {
    fallbackSchema: revertFileFallbackSchema,
  })
  const { project_id: projectId } = params
  const { version, pathname } = body
  const userId = SessionManager.getLoggedInUserId(req.session)

  const project = await ProjectGetter.promises.getProject(projectId, {
    overleaf: 1,
  })
  if (project && fileTreeIsInHistory(project)) {
    let reverted
    try {
      reverted = await HistoryRestoreManager.revertFileInHistory(project, {
        version,
        pathname,
        userId,
      })
    } catch (err) {
      return _handleHistoryError(err, req, res, projectId)
    }
    _auditRestore(req, projectId, userId, {
      version,
      scope: 'file',
      pathname,
      restoredPathname: reverted.pathname,
      historyVersion: reverted.version,
    })
    return res.json({ path: reverted.pathname, version: reverted.version })
  }

  const entity = await RestoreManager.promises.revertFile(
    userId,
    projectId,
    version,
    pathname,
    {}
  )

  _auditRestore(req, projectId, userId, {
    version,
    scope: 'file',
    pathname,
    restoredEntityId: entity._id,
  })

  res.json({
    type: entity.type,
    id: entity._id,
  })
}

const revertProjectSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  body: z.strictObject({
    version: z.number().int().min(0),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const revertProjectFallbackSchema = z.object({
  params: z.object({
    project_id: zz.objectId(),
  }),
  body: z.object({
    version: z.number().int().min(0),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function revertProject(req, res, next) {
  const { params, body } = parseReq(req, revertProjectSchema, {
    fallbackSchema: revertProjectFallbackSchema,
  })
  const { project_id: projectId } = params
  const { version } = body
  const userId = SessionManager.getLoggedInUserId(req.session)

  const project = await ProjectGetter.promises.getProject(projectId, {
    overleaf: 1,
  })
  if (project && fileTreeIsInHistory(project)) {
    let restored
    try {
      restored = await HistoryRestoreManager.revertProjectInHistory(project, {
        version,
        userId,
      })
    } catch (err) {
      return _handleHistoryError(err, req, res, projectId)
    }
    _auditRestore(req, projectId, userId, {
      version,
      scope: 'project',
      restoredPathnames: restored.pathnames,
      historyVersion: restored.version,
    })
    return res.json({
      paths: restored.pathnames,
      version: restored.version,
    })
  }

  const reverted = await RestoreManager.promises.revertProject(
    userId,
    projectId,
    version
  )

  _auditRestore(req, projectId, userId, {
    version,
    scope: 'project',
    restoredEntities: reverted,
  })

  res.json(reverted)
}

const getLabelsSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const getLabelsFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function getLabels(req, res, next) {
  const { params } = parseReq(req, getLabelsSchema, {
    fallbackSchema: getLabelsFallbackSchema,
  })
  const projectId = params.Project_id

  let labels = await fetchJson(
    `${settings.apis.project_history.url}/project/${projectId}/labels`
  )
  labels = await _enrichLabels(labels)

  res.json(labels)
}

const createLabelSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    comment: z.string(),
    version: z.number().int().min(0),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const createLabelFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    comment: z.string(),
    version: z.number().int().min(0),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function createLabel(req, res, next) {
  const { params, body } = parseReq(req, createLabelSchema, {
    fallbackSchema: createLabelFallbackSchema,
  })
  const projectId = params.Project_id
  const { comment, version } = body
  const userId = SessionManager.getLoggedInUserId(req.session)

  let label = await fetchJson(
    `${settings.apis.project_history.url}/project/${projectId}/labels`,
    {
      method: 'POST',
      json: { comment, version, user_id: userId },
    }
  )
  label = await _enrichLabel(label)

  res.json(label)
}

/**
 * @param {any} label
 */
async function _enrichLabel(label) {
  const newLabel = Object.assign({}, label)
  if (!label.user_id) {
    newLabel.user_display_name = _displayNameForUser(null)
    return newLabel
  }

  const user = await UserGetter.promises.getUser(label.user_id, {
    first_name: 1,
    last_name: 1,
    email: 1,
  })
  newLabel.user_display_name = _displayNameForUser(user)
  return newLabel
}

/**
 * @param {any} labels
 */
async function _enrichLabels(labels) {
  if (!labels || !labels.length) {
    return []
  }
  const uniqueUsers = new Set(
    labels.map(/** @param {any} label */ label => label.user_id)
  )

  // For backwards compatibility, and for anonymously created labels in SP
  // expect missing user_id fields
  uniqueUsers.delete(undefined)

  if (!uniqueUsers.size) {
    return labels
  }

  const rawUsers = await UserGetter.promises.getUsers(Array.from(uniqueUsers), {
    first_name: 1,
    last_name: 1,
    email: 1,
  })
  const users = new Map(
    rawUsers.map(/** @param {any} user */ user => [String(user._id), user])
  )

  labels.forEach(
    /** @param {any} label */ label => {
      const user = users.get(label.user_id)
      label.user_display_name = _displayNameForUser(user)
    }
  )
  return labels
}

/**
 * @param {any} user
 */
function _displayNameForUser(user) {
  if (user == null) {
    return 'Anonymous'
  }
  if (user.name) {
    return user.name
  }
  let name = [user.first_name, user.last_name]
    .filter(n => n != null)
    .join(' ')
    .trim()
  if (name === '') {
    name = user.email.split('@')[0]
  }
  if (!name) {
    return '?'
  }
  return name
}

const deleteLabelSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    label_id: zz.objectId(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const deleteLabelFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
    label_id: zz.objectId(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function deleteLabel(req, res, next) {
  const { params } = parseReq(req, deleteLabelSchema, {
    fallbackSchema: deleteLabelFallbackSchema,
  })
  const { Project_id: projectId, label_id: labelId } = params
  const userId = SessionManager.getLoggedInUserId(req.session)

  const project = await ProjectGetter.promises.getProject(projectId, {
    owner_ref: true,
  })

  // If the current user is the project owner, we can use the non-user-specific
  // delete label endpoint. Otherwise, we have to use the user-specific version
  // (which only deletes the label if it is owned by the user)
  const deleteEndpointUrl = project.owner_ref.equals(userId)
    ? `${settings.apis.project_history.url}/project/${projectId}/labels/${labelId}`
    : `${settings.apis.project_history.url}/project/${projectId}/user/${userId}/labels/${labelId}`

  await fetchNothing(deleteEndpointUrl, {
    method: 'DELETE',
  })
  res.sendStatus(204)
}

const downloadZipOfVersionSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
    version: z.coerce.number().int().min(0),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function downloadZipOfVersion(req, res, next) {
  const { params } = parseReq(req, downloadZipOfVersionSchema)
  const { project_id: projectId, version } = params
  const userId = SessionManager.getLoggedInUserId(req.session)

  /** @type {any} */
  const project = await ProjectDetailsHandler.promises.getDetails(projectId)
  const v1Id =
    project.overleaf && project.overleaf.history && project.overleaf.history.id

  if (v1Id == null) {
    logger.error(
      { projectId, version },
      'got request for zip version of non-v1 history project'
    )
    return res.sendStatus(402)
  }

  await _pipeHistoryZipToResponse(
    v1Id,
    version,
    `${project.name} (Version ${version})`,
    req,
    res
  )

  ProjectAuditLogHandler.addEntryIfManagedInBackground(
    projectId,
    'project-history-version-downloaded',
    userId,
    req.ip,
    {
      version,
      projectName: project.name,
    }
  )
}

/**
 * @param {any} v1ProjectId
 * @param {any} version
 * @param {any} name
 * @param {Request} req
 * @param {Response} res
 */
async function _pipeHistoryZipToResponse(v1ProjectId, version, name, req, res) {
  if (req.destroyed) {
    // client has disconnected -- skip project history api call and download
    return
  }
  // increase timeout to 6 minutes
  res.setTimeout(6 * 60 * 1000)
  const url = `${settings.apis.v1_history.url}/projects/${v1ProjectId}/version/${version}/zip`
  const basicAuth = {
    user: settings.apis.v1_history.user,
    password: settings.apis.v1_history.pass,
  }

  if (!Features.hasFeature('saas')) {
    let stream
    try {
      // GCS can stream large files for multiple hours so we don't want to timeout
      stream = await fetchStream(url, { basicAuth, signal: NO_TIMEOUT })
    } catch (/** @type {any} */ err) {
      if (err instanceof RequestFailedError && err.response.status === 404) {
        return res.sendStatus(404)
      } else {
        throw err
      }
    }

    prepareZipAttachment(res, `${name}.zip`)

    try {
      await pipeline(stream, res)
    } catch (/** @type {any} */ err) {
      // If the downstream request is cancelled, we get an
      // ERR_STREAM_PREMATURE_CLOSE.
      if (!isPrematureClose(err)) {
        throw err
      }
    }
    return
  }

  let body
  try {
    body = await fetchJson(url, {
      method: 'POST',
      basicAuth,
    })
  } catch (/** @type {any} */ err) {
    if (err instanceof RequestFailedError && err.response.status === 404) {
      throw new Errors.NotFoundError('zip not found')
    } else {
      throw err
    }
  }

  if (req.destroyed) {
    // client has disconnected -- skip delayed s3 download
    return
  }

  if (!body.zipUrl) {
    throw new OError('Missing zipUrl, cannot fetch zip file', {
      v1ProjectId,
      body,
    })
  }

  // retry for about 6 minutes starting with short delay
  let retryDelay = 2000
  let attempt = 0
  while (true) {
    attempt += 1
    await setTimeout(retryDelay)

    if (req.destroyed) {
      // client has disconnected -- skip s3 download
      return
    }

    // increase delay by 1 second up to 10
    if (retryDelay < 10000) {
      retryDelay += 1000
    }

    try {
      // GCS can stream large files for multiple hours so we don't want to timeout
      const stream = await fetchStream(body.zipUrl, {
        signal: NO_TIMEOUT,
      })
      prepareZipAttachment(res, `${name}.zip`)
      await pipeline(stream, res)
    } catch (/** @type {any} */ err) {
      if (attempt > MAX_HISTORY_ZIP_ATTEMPTS) {
        throw err
      }

      if (err instanceof RequestFailedError && err.response.status === 404) {
        // File not ready yet. Retry.
        continue
      } else if (isPrematureClose(err)) {
        // Downstream request cancelled. Retry.
        continue
      } else {
        // Unknown error. Log and retry.
        logger.warn(
          { err, v1ProjectId, version, retryAttempt: attempt },
          'history s3 proxying error'
        )
        continue
      }
    }

    // We made it through. No need to retry anymore. Exit loop
    break
  }
}

const getLatestHistorySchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function getLatestHistory(req, res, next) {
  const { params } = parseReq(req, getLatestHistorySchema)
  const projectId = params.project_id
  const history = await HistoryManager.promises.getLatestHistory(projectId)
  res.json(history)
}

const applyChangeSchema = z.object({
  params: z.object({
    project_id: zz.objectId(),
  }),
  body: editorChangeSchema,
})

/**
 * Submit one change to a project whose contents history owns.
 *
 * The HTTP counterpart of real-time's `applyHistoryOt` rpc, for a client not
 * holding a socket. The author comes from the session and history announces
 * the change, so it is indistinguishable from one submitted over the socket.
 *
 * @param {any} req
 * @param {any} res
 * @param {any} next
 */
async function applyChange(req, res, next) {
  const { params, body } = parseReq(req, applyChangeSchema)
  const projectId = params.project_id

  const project = await ProjectGetter.promises.getProject(projectId, {
    overleaf: 1,
  })
  if (!project) {
    return HttpErrorHandler.notFound(req, res)
  }
  if (!fileTreeIsInHistory(project)) {
    return HttpErrorHandler.conflict(
      req,
      res,
      'project does not use project-level history-ot'
    )
  }

  const userId = SessionManager.getLoggedInUserId(req.session)
  // 422 rather than 403, so the client gives up instead of resending.
  if (namesAnotherTrackedChangeAuthor(body.change.operations, userId)) {
    return HttpErrorHandler.unprocessableEntity(
      req,
      res,
      'tracked change names another user as its author'
    )
  }

  try {
    const { status, latestVersion } = await applyEditorChange(
      projectId,
      userId,
      body
    )
    // Return only the necessary information to the client
    res.json({ status, latestVersion })
  } catch (err) {
    if (err instanceof Errors.ConflictingHistoryChangeError) {
      return HttpErrorHandler.conflict(
        req,
        res,
        'change cannot be applied at its base version'
      )
    } else if (err instanceof Errors.UnprocessableHistoryChangeError) {
      return HttpErrorHandler.unprocessableEntity(
        req,
        res,
        'change rejected by history'
      )
    }
    throw err
  }
}

const getChangesSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  query: z.object({
    since: z.coerce.number().int().min(0),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function getChanges(req, res, next) {
  const { params, query } = parseReq(req, getChangesSchema)
  const response = await HistoryManager.promises.getChanges(params.project_id, {
    since: query.since,
  })
  res.json(response)
}

const getChangesInCurrentChunkSchema = z.object({
  params: z.strictObject({
    project_id: zz.objectId(),
  }),
  query: z.strictObject({
    since: z.coerce.number().int().min(0),
  }),
})

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
async function getChangesInCurrentChunk(req, res, next) {
  const { params, query } = parseReq(req, getChangesInCurrentChunkSchema)
  try {
    const changes = await HistoryManager.promises.getChangesInCurrentChunk(
      params.project_id,
      query.since
    )
    res.json({ changes })
  } catch (err) {
    if (err instanceof VersionOutsideCurrentChunkError) {
      return HttpErrorHandler.conflict(
        req,
        res,
        'version is not in the current chunk'
      )
    }
    if (err instanceof VersionOutOfBoundsError) {
      return HttpErrorHandler.badRequest(req, res, 'version out of bounds')
    }
    throw err
  }
}

/**
 * @param {any} err
 */
function isPrematureClose(err) {
  return (
    err instanceof Error &&
    'code' in err &&
    (err.code === 'ERR_STREAM_PREMATURE_CLOSE' ||
      err.code === 'ERR_STREAM_UNABLE_TO_PIPE')
  )
}

export default {
  getBlob: expressify(getBlob),
  headBlob: expressify(headBlob),
  proxyToHistoryApi: expressify(proxyToHistoryApi),
  proxyToHistoryApiAndInjectUserDetails: expressify(
    proxyToHistoryApiAndInjectUserDetails
  ),
  resyncProjectHistory: expressify(resyncProjectHistory),
  recordProjectModified: expressify(recordProjectModified),
  restoreFileFromV2: expressify(restoreFileFromV2),
  revertFile: expressify(revertFile),
  revertProject: expressify(revertProject),
  getLabels: expressify(getLabels),
  createLabel: expressify(createLabel),
  deleteLabel: expressify(deleteLabel),
  downloadZipOfVersion: expressify(downloadZipOfVersion),
  getLatestHistory: expressify(getLatestHistory),
  getChanges: expressify(getChanges),
  getChangesInCurrentChunk: expressify(getChangesInCurrentChunk),
  applyChange: expressify(applyChange),
  _displayNameForUser,
  promises: {
    _pipeHistoryZipToResponse,
  },
}
