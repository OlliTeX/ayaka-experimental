import OError from '@overleaf/o-error'
import RequestParser from './RequestParser.js'
import CompileManager from './CompileManager.js'
import Settings from '@overleaf/settings'
import Metrics from '@overleaf/metrics'
import * as DiskCleanup from './DiskCleanup.js'
import * as CompileState from './CompileState.js'
import logger from '@overleaf/logger'
import Errors from './Errors.js'
import { parseReq, z, zz } from '@overleaf/validation-tools'
import { compileRequestBodySchema } from './schemas.js'

// project_id is a Mongo ObjectId in the common case, but this service is also
// hit directly by clsi-perf and by v1 submission/export flows using a bare
// alphanumeric submission id (see zz.objectId().or(zz.submissionId()) in
// web's ClsiURLHelpers.mjs, which this mirrors); user_id, when present, is
// always a Mongo ObjectId.
const projectOrUserParamsSchema = z.strictObject({
  project_id: zz.objectId().or(zz.submissionId()),
  user_id: zz.objectId().optional(),
})

// web's ClsiManager.mjs (_getCompilerUrl / _makeRequestWithClsiServerId)
// appends these to every GET it makes against this service, for backend
// routing and metrics; none of them are read by the handlers below. Spread
// into each affected route's strictObject query schema so genuine requests
// aren't rejected.
const clsiRoutingQueryFields = {
  compileBackendClass: zz.compileBackendClass().optional(),
  compileGroup: zz.compileGroup().optional(),
  clsiserverid: zz.clsiServerId().optional(),
}

// a status that is not answered with a 200
const STATUS_CODES = {
  'compile-in-progress': 423, // Locked
  conflict: 409,
  'missing-updates': 409,
  unavailable: 503,
  error: 500,
}

const compileSchema = z.object({
  params: projectOrUserParamsSchema,
  body: compileRequestBodySchema,
})

function compile(req, res, next) {
  const persisted = req.get('X-Persisted-CLSI-Server-Id')
  if (persisted && persisted !== Settings.apis.clsi.clsiServerId) {
    // haproxy routed away from the persisted server, e.g. it is load-shedding or gone.
    // web persists this server and retries here, so a stop request finds the compile.
    Metrics.inc('compile-request-misdirected')
    return res.status(421).end() // 421 Misdirected Request
  }
  const { params, body } = parseReq(req, compileSchema, { logOnly: true })
  const timer = new Metrics.Timer('compile-request')
  RequestParser.parse(body, function (error, request) {
    if (error) {
      return next(error)
    }
    timer.opts = request.metricsOpts
    request.project_id = params.project_id
    if (params.user_id != null) {
      request.user_id = params.user_id
    }
    CompileState.recordUse(
      CompileState.getCompileName(request.project_id, request.user_id)
    )
    const stats = {}
    const timings = {}
    const caller = new AbortController()
    res.once('close', () => caller.abort())
    CompileManager.doCompileWithLock(
      request,
      stats,
      timings,
      caller.signal,
      (error, result) => {
        let {
          status,
          error: compileError = null,
          buildId,
          outputFiles,
          baseHistoryVersion,
          clsiCacheShard,
          first,
          asyncContext,
          stateVersion,
        } = result || {}
        if (outputFiles == null) {
          outputFiles = []
        }
        if (error instanceof Errors.AlreadyCompilingError) {
          status = 'compile-in-progress'
        } else if (error instanceof Errors.FilesOutOfSyncError) {
          status = 'conflict'
          logger.warn(
            {
              projectId: request.project_id,
              userId: request.user_id,
            },
            'files out of sync, please retry'
          )
        } else if (error instanceof Errors.MissingUpdatesError) {
          status = 'missing-updates'
          baseHistoryVersion = error.info.baseHistoryVersion
        } else if (error instanceof Errors.TooManyCompileRequestsError) {
          status = 'unavailable'
        } else if (error) {
          status = 'error'
          logger.error(
            { err: error, projectId: request.project_id },
            'error running compile'
          )
        }

        timer.done({ async: request.async ? 'true' : 'false' })
        const resp = {
          compile: {
            status,
            error: error?.message || error || compileError,
            baseHistoryVersion,
            stats,
            timings,
            buildId,
            clsiCacheShard,
            first,
            asyncContext,
            instanceType: Settings.apis.clsi.instanceType,
            zone: Settings.apis.clsi.zone,
            isSpotInstance: Settings.apis.clsi.isSpotInstance,
            outputUrlPrefix: Settings.apis.clsi.outputUrlPrefix,
            outputFiles,
            stateVersion,
          },
        }
        res.status(STATUS_CODES[status] ?? 200).send(resp)
      }
    )
  })
}

const projectOrUserOnlyParamsSchema = z.object({
  params: projectOrUserParamsSchema,
})

function stopCompile(req, res, next) {
  const { params } = parseReq(req, projectOrUserOnlyParamsSchema, {
    logOnly: true,
  })
  const { project_id: projectId, user_id: userId } = params
  CompileManager.stopCompile(projectId, userId, function (error) {
    if (error) {
      return next(error)
    }
    res.sendStatus(204)
  })
}

const waitForCompileSchema = z.object({
  params: projectOrUserParamsSchema.extend({
    build_id: zz.buildId(),
  }),
  query: z.strictObject({
    timeoutMs: z.coerce.number().int().positive(),
    // the state of the build that the caller saw
    stateVersion: z.coerce.number().int().nonnegative().optional(),
    ...clsiRoutingQueryFields,
  }),
})

function waitForCompile(req, res, next) {
  const { params, query } = parseReq(req, waitForCompileSchema)
  const { project_id: projectId, user_id: userId, build_id: buildId } = params
  const { timeoutMs, stateVersion } = query
  const caller = new AbortController()
  res.once('close', () => caller.abort())
  CompileManager.waitForCompile(
    projectId,
    userId,
    buildId,
    AbortSignal.any([caller.signal, AbortSignal.timeout(timeoutMs)]),
    stateVersion,
    (error, body) => {
      if (caller.signal.aborted) return
      if (error) return next(error)
      res.json(body)
    }
  )
}

function clearCache(req, res, next) {
  const { params } = parseReq(req, projectOrUserOnlyParamsSchema, {
    logOnly: true,
  })
  const { project_id: projectId, user_id: userId } = params
  CompileManager.stopCompile(projectId, userId, error => {
    if (error) return next(OError.tag(error, 'stop compile'))
    DiskCleanup.removeCompile(
      CompileState.getCompileName(projectId, userId),
      'cleared'
    ).then(
      // 423 when a compile took the lock after the stop.
      removed => res.sendStatus(removed ? 204 : 423),
      error => next(OError.tag(error, 'clear project'))
    )
  })
}

// imageName is validated against the allowlist enforced by
// CompileManager._runSynctex (Errors.InvalidParameter -> 400), same as
// before, since (like compile.options.imageName) it has no fixed vocabulary
// independent of deployment settings.
const syncFromCodeSchema = z.object({
  params: projectOrUserParamsSchema,
  query: z.strictObject({
    file: zz.filepath(),
    line: z.coerce.number().int(),
    column: z.coerce.number().int(),
    imageName: z.string().optional(),
    editorId: z.uuid().optional(),
    buildId: zz.buildId().optional(),
    compileFromClsiCache: z.stringbool().default(false),
    ...clsiRoutingQueryFields,
  }),
})

// Rollout-temporary fallback (loosened primary schema; no zod validation
// existed for this route on main); delete when this route's
// REQ_VALIDATION_MODE instrumentation is removed.
const syncFromCodeFallbackSchema = z.object({
  params: z.object({
    project_id: z.string(),
    user_id: z.string().optional(),
  }),
  query: z.object({
    file: z.string(),
    line: z.coerce.number(),
    column: z.coerce.number(),
    imageName: z.string().optional(),
    editorId: z.string().optional(),
    buildId: z.string().optional(),
    compileFromClsiCache: z.stringbool().default(false),
  }),
})

function syncFromCode(req, res, next) {
  const { params, query } = parseReq(req, syncFromCodeSchema, {
    logOnly: true,
    fallbackSchema: syncFromCodeFallbackSchema,
  })
  const { file, editorId, buildId, compileFromClsiCache, line, column } = query
  const { imageName } = query
  const { project_id: projectId, user_id: userId } = params
  CompileManager.syncFromCode(
    projectId,
    userId,
    file,
    line,
    column,
    { imageName, editorId, buildId, compileFromClsiCache },
    function (error, pdfPositions, downloadedFromCache) {
      if (error) {
        return next(error)
      }
      res.json({
        pdf: pdfPositions,
        downloadedFromCache,
      })
    }
  )
}

const syncFromPdfSchema = z.object({
  params: projectOrUserParamsSchema,
  query: z.strictObject({
    page: z.coerce.number().int(),
    h: z.coerce.number(),
    v: z.coerce.number(),
    imageName: z.string().optional(),
    editorId: z.uuid().optional(),
    buildId: zz.buildId().optional(),
    compileFromClsiCache: z.stringbool().default(false),
    ...clsiRoutingQueryFields,
  }),
})

// Rollout-temporary fallback (loosened primary schema; no zod validation
// existed for this route on main); delete when this route's
// REQ_VALIDATION_MODE instrumentation is removed.
const syncFromPdfFallbackSchema = z.object({
  params: z.object({
    project_id: z.string(),
    user_id: z.string().optional(),
  }),
  query: z.object({
    page: z.coerce.number(),
    h: z.coerce.number(),
    v: z.coerce.number(),
    imageName: z.string().optional(),
    editorId: z.string().optional(),
    buildId: z.string().optional(),
    compileFromClsiCache: z.stringbool().default(false),
  }),
})

function syncFromPdf(req, res, next) {
  const { params, query } = parseReq(req, syncFromPdfSchema, {
    logOnly: true,
    fallbackSchema: syncFromPdfFallbackSchema,
  })
  const { page, h, v, editorId, buildId, compileFromClsiCache } = query
  const { imageName } = query
  const { project_id: projectId, user_id: userId } = params
  CompileManager.syncFromPdf(
    projectId,
    userId,
    page,
    h,
    v,
    { imageName, editorId, buildId, compileFromClsiCache },
    function (error, codePositions, downloadedFromCache) {
      if (error) {
        return next(error)
      }
      res.json({
        code: codePositions,
        downloadedFromCache,
      })
    }
  )
}

const wordcountSchema = z.object({
  params: projectOrUserParamsSchema,
  query: z.strictObject({
    file: zz.filepath().default('main.tex'),
    image: z.string().optional(),
    ...clsiRoutingQueryFields,
  }),
})

// Rollout-temporary fallback (loosened primary schema; no zod validation
// existed for this route on main); delete when this route's
// REQ_VALIDATION_MODE instrumentation is removed.
const wordcountFallbackSchema = z.object({
  params: z.object({
    project_id: z.string(),
    user_id: z.string().optional(),
  }),
  query: z.object({
    file: z.string().default('main.tex'),
    image: z.string().optional(),
  }),
})

function wordcount(req, res, next) {
  const { params, query } = parseReq(req, wordcountSchema, {
    logOnly: true,
    fallbackSchema: wordcountFallbackSchema,
  })
  const { file, image } = query
  const { project_id: projectId, user_id: userId } = params
  logger.debug({ image, file, projectId }, 'word count request')

  // The compile dir may be recreated, track it for the disk cleanup.
  CompileState.recordUse(CompileState.getCompileName(projectId, userId))
  CompileManager.wordcount(
    projectId,
    userId,
    file,
    image,
    null,
    function (error, result) {
      if (error) {
        return next(error)
      }
      res.json({
        texcount: result,
      })
    }
  )
}

const wordcountWithSyncSchema = z.object({
  params: projectOrUserParamsSchema,
  query: wordcountSchema.shape.query,
  body: compileRequestBodySchema,
})

// Same as wordcount, but carrying the project state as a compile request body.
// texcount reads the sources from the compile dir, which only a previous
// compile on this clsi populates -- and there may not have been one, e.g. when
// the editor served the PDF from clsi-cache, which stores output files only.
function wordcountWithSync(req, res, next) {
  const { params, query, body } = parseReq(req, wordcountWithSyncSchema)
  const { file, image } = query
  const { project_id: projectId, user_id: userId } = params
  logger.debug({ image, file, projectId }, 'word count request with sync')

  RequestParser.parse(body, function (error, request) {
    if (error) {
      return next(error)
    }
    request.project_id = projectId
    if (userId != null) {
      request.user_id = userId
    }
    CompileState.recordUse(CompileState.getCompileName(projectId, userId))
    CompileManager.wordcount(
      projectId,
      userId,
      file,
      image,
      request,
      function (error, result) {
        if (error instanceof Errors.MissingUpdatesError) {
          return res.status(409).json({
            baseHistoryVersion: error.info.baseHistoryVersion,
          })
        }
        if (error instanceof Errors.AlreadyCompilingError) {
          return res.status(423).send('compile in progress') // Http 423 Locked
        }
        if (error instanceof Errors.TooManyCompileRequestsError) {
          return res.status(503).send('too many concurrent requests')
        }
        if (error) {
          return next(error)
        }
        res.json({
          texcount: result,
        })
      }
    )
  })
}

function status(req, res, next) {
  res.send('OK')
}

export default {
  compile,
  stopCompile,
  waitForCompile,
  clearCache,
  syncFromCode,
  syncFromPdf,
  wordcount,
  wordcountWithSync,
  status,
}
