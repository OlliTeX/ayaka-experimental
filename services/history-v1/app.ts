/* eslint-disable no-console */

// Metrics must be initialized before importing anything else
import '@overleaf/metrics/initialize.js'

import Settings from '@overleaf/settings'
import Events from 'node:events'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import type { Server } from 'node:http'
import helmet from 'helmet'
import HTTPStatus from 'http-status'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import * as security from './api/middleware/security.ts'
import healthChecks from './api/controllers/health_checks.ts'
import { mongodb, loadGlobalBlobs } from './storage/index.ts'
import projectsRoutes from './api/routes/projects.ts'
import projectImportRoutes from './api/routes/project_import.ts'
import {
  createHandleValidationError,
  getRawReqInput,
} from '@overleaf/validation-tools'

Events.setMaxListeners(20)
type HttpError = Error & {
  status?: number
  statusCode?: number
  headers?: Record<string, string>
}

const app = Object.assign(express(), { setup: appSetup })
export default app

const handleValidationError = createHandleValidationError(
  HTTPStatus.UNPROCESSABLE_ENTITY
)

logger.initialize('history-v1')
Metrics.open_sockets.monitor()
Metrics.injectMetricsRoute(app)
app.use(Metrics.http.monitor(logger))
Metrics.leaked_sockets.monitor(logger)

let shuttingDown = false
let shutDownTime = 0

// Project ids, blob hashes, versions and timestamps, so late requests group by
// route rather than each being unique. Logging the raw url would also record
// the token some endpoints accept as a query parameter.
function normalizePath(path: string) {
  return path
    .split('/')
    .map(segment =>
      /^[0-9a-f]{24}$/.test(segment) ||
      /^[0-9a-f]{40}$/.test(segment) ||
      /^\d+$/.test(segment)
        ? ':id'
        : segment
    )
    .join('/')
}

// Ahead of the body parsers, so a late request rejected for an oversized or
// malformed body is still logged and still told to close the connection.
app.use(function (req, res, next) {
  if (shuttingDown) {
    logger.warn(
      {
        method: req.method,
        path: normalizePath(req.path),
        timeSinceShutdown: Date.now() - shutDownTime,
      },
      'request received after shutting down'
    )
    res.set('Connection', 'close')
  }
  next()
})

// We may have fairly large JSON bodies when receiving large Changes. Clients
// may have to handle 413 status codes and try creating files instead of sending
// text content in changes.
app.use(express.json({ limit: '12MB' }))
app.use(
  express.urlencoded({
    extended: false,
  })
)

security.setupSSL(app)
security.setupBasicHttpAuthForSwaggerDocs(app)

const HTTP_REQUEST_TIMEOUT = Settings.httpRequestTimeout
app.use(function (req, res, next) {
  res.setTimeout(HTTP_REQUEST_TIMEOUT)
  next()
})

app.get('/', function (req, res) {
  res.send('')
})

// Readiness only. Liveness must keep passing or we get restarted mid-drain.
app.get('/status', (req, res) => {
  if (shuttingDown) {
    return res.sendStatus(503)
  }
  healthChecks.status(req, res)
})
app.get('/health_check', healthChecks.healthCheck)

app.get('/smoke_test', healthChecks.smokeTest)

app.get('/docs', function (req, res) {
  res.send('OK')
})

function setupErrorHandling() {
  app.use(function (req, res, next) {
    const err: HttpError = new Error('Not Found')
    err.status = HTTPStatus.NOT_FOUND
    return next(err)
  })

  app.use(handleValidationError)

  app.use(function (
    err: HttpError,
    req: Request,
    res: Response,
    next: NextFunction
  ) {
    // terminal error handler must not throw while extracting log context
    // (case 2: final error-handler logging)
    const { params, body } = getRawReqInput(req)
    const projectId = params?.project_id || body?.projectId
    logger.error({ err, projectId }, err.message)

    if (res.headersSent) {
      return next(err)
    }

    // Handle errors that specify a statusCode. Some come from our code. Some
    // bubble up from AWS SDK, but they sometimes have the statusCode set to
    // 200, notably some InternalErrors and TimeoutErrors, so we have to guard
    // against that. We also check `status`, but `statusCode` is preferred.
    const statusCode = err.statusCode || err.status
    if (err.headers) {
      res.set(err.headers)
    }

    if (statusCode && statusCode >= 400 && statusCode < 600) {
      res.status(statusCode)
    } else {
      res.status(HTTPStatus.INTERNAL_SERVER_ERROR)
    }

    const sendErrorToClient = app.get('env') === 'development'
    res.json({
      message: err.message,
      error: sendErrorToClient ? err : {},
    })
  })
}

async function appSetup() {
  await mongodb.client.connect()
  logger.info('Connected to MongoDB')
  await loadGlobalBlobs()
  logger.info('Global blobs loaded')
  app.use(helmet())
  app.use('/api', projectsRoutes)
  app.use('/api', projectImportRoutes)
  setupErrorHandling()
}

// Must exceed readinessProbe (periodSeconds * failureThreshold).
// Closing the listener while the service still routes here turns resets into
// connection refusals.
const TRAFFIC_DRAIN_DELAY_IN_MS = Settings.gracefulShutdownDelaySeconds * 1000

// Both delays together must stay under terminationGracePeriodSeconds.
const CONNECTION_DRAIN_TIMEOUT_IN_MS =
  Settings.gracefulShutdownTimeoutSeconds * 1000

function exitAfterFlushingLogs() {
  setTimeout(() => {
    process.exit()
  }, 100)
}

function handleShutdownSignal(server: Server, signal: NodeJS.Signals) {
  logger.info({ signal }, 'received interrupt, cleaning up')
  if (shuttingDown) {
    logger.warn({ signal }, 'already shutting down, ignoring interrupt')
    return
  }
  shuttingDown = true
  shutDownTime = Date.now()

  setTimeout(() => {
    logger.info({ signal }, 'traffic drained, closing server')
    server.close(() => {
      logger.info({ signal }, 'server closed')
      exitAfterFlushingLogs()
    })
    server.closeIdleConnections()
    setTimeout(() => {
      logger.info({ signal }, 'shutdown timed out, exiting')
      server.closeAllConnections()
      exitAfterFlushingLogs()
    }, CONNECTION_DRAIN_TIMEOUT_IN_MS)
  }, TRAFFIC_DRAIN_DELAY_IN_MS)
}

async function startApp() {
  await app.setup()

  const port = parseInt(process.env.PORT ?? '', 10) || 3100
  const server = app.listen(port, () => {
    Metrics.event_loop.monitor(logger)
    Metrics.memory.monitor(logger)
  })

  process.on('SIGTERM', signal => handleShutdownSignal(server, signal))
}

// Run this if we're called directly
if (import.meta.main) {
  startApp().catch(err => {
    console.error(err)
    process.exit(1)
  })
}
