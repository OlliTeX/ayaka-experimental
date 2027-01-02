// Metrics must be initialized before importing anything else
import '@overleaf/metrics/initialize.js'

import CompileController from './app/js/CompileController.js'
import CompileManager from './app/js/CompileManager.js'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import LoggerSerializers from './app/js/LoggerSerializers.js'

import Metrics from '@overleaf/metrics'
import smokeTest from './test/smoke/js/SmokeTests.js'
import Errors from './app/js/Errors.js'
import ClsiMetrics from './app/js/Metrics.js'
import HostMetrics from './app/js/HostMetrics.js'
import OutputController from './app/js/OutputController.js'

import * as DiskCleanup from './app/js/DiskCleanup.js'
import * as LoadAgent from './app/js/LoadAgent.js'
import Modules from './app/js/Modules.js'

import express from 'express'

import net from 'node:net'
import ConversionController from './app/js/ConversionController.js'
import FileUploadMiddleware from './app/js/FileUploadMiddleware.js'
import { handleValidationError } from '@overleaf/validation-tools'
logger.initialize('clsi')
logger.logger.serializers.clsiRequest = LoggerSerializers.clsiRequest

Metrics.open_sockets.monitor(true)
Metrics.memory.monitor(logger)
Metrics.leaked_sockets.monitor(logger)
HostMetrics.monitor()

DiskCleanup.init()
Modules.notify('init')
const app = express()

Metrics.injectMetricsRoute(app)
app.use(Metrics.http.monitor(logger))

// Compile requests can take longer than the default two
// minutes (including file download time), so bump up the
// timeout a bit.
const TIMEOUT = 630 * 1000 // 10.5 minutes - 30 seconds download allowance
app.use(function (req, res, next) {
  req.setTimeout(TIMEOUT)
  res.setTimeout(TIMEOUT)
  res.removeHeader('X-Powered-By')
  next()
})

app.post(
  '/project/:project_id/compile',
  express.json({ limit: Settings.compileSizeLimit }),
  CompileController.compile
)
app.post('/project/:project_id/compile/stop', CompileController.stopCompile)
app.get(
  '/project/:project_id/build/:build_id/wait-for-compile',
  CompileController.waitForCompile
)
app.delete('/project/:project_id', CompileController.clearCache)

app.get('/project/:project_id/sync/code', CompileController.syncFromCode)
app.get('/project/:project_id/sync/pdf', CompileController.syncFromPdf)
app.get('/project/:project_id/wordcount', CompileController.wordcount)
app.post(
  '/project/:project_id/wordcount',
  express.json({ limit: Settings.compileSizeLimit }),
  CompileController.wordcountWithSync
)
app.get('/project/:project_id/status', CompileController.status)
app.post('/project/:project_id/status', CompileController.status)

// Per-user containers
app.post(
  '/project/:project_id/user/:user_id/compile',
  express.json({ limit: Settings.compileSizeLimit }),
  CompileController.compile
)
app.post(
  '/project/:project_id/user/:user_id/compile/stop',
  CompileController.stopCompile
)
app.get(
  '/project/:project_id/user/:user_id/build/:build_id/wait-for-compile',
  CompileController.waitForCompile
)
app.delete('/project/:project_id/user/:user_id', CompileController.clearCache)

app.get(
  '/project/:project_id/user/:user_id/sync/code',
  CompileController.syncFromCode
)
app.get(
  '/project/:project_id/user/:user_id/sync/pdf',
  CompileController.syncFromPdf
)
app.get(
  '/project/:project_id/user/:user_id/wordcount',
  CompileController.wordcount
)
app.post(
  '/project/:project_id/user/:user_id/wordcount',
  express.json({ limit: Settings.compileSizeLimit }),
  CompileController.wordcountWithSync
)

// This needs to be before GET /project/:project_id/build/:build_id/output/*
app.get(
  '/project/:project_id/build/:build_id/output/output.zip',
  express.json(),
  OutputController.createOutputZip
)

// This needs to be before GET /project/:project_id/user/:user_id/build/:build_id/output/*
app.get(
  '/project/:project_id/user/:user_id/build/:build_id/output/output.zip',
  express.json(),
  OutputController.createOutputZip
)

// Conversion endpoints
// Keep old route for backwards compatibility during CLSI/web deploy transition.
// conversionType is threaded in directly (rather than via a query.type-setting
// middleware) so the shared handler never needs to distinguish "the client
// sent type=docx" from "this route only ever means docx".
app.post(
  '/convert/docx-to-latex',
  FileUploadMiddleware.multerMiddleware,
  ConversionController.convertDocxToLaTeX
)
app.post(
  '/convert/document-to-latex',
  FileUploadMiddleware.multerMiddleware,
  ConversionController.convertDocumentToLaTeX
)
app.post(
  '/project/:project_id/user/:user_id/download/project-to-document',
  express.json({ limit: Settings.compileSizeLimit }),
  ConversionController.convertProjectToDocument
)
app.post(
  '/convert/pdf-to-jpeg',
  FileUploadMiddleware.multerMiddleware,
  ConversionController.convertPDFToJPEG
)

if (process.env.NODE_ENV === 'development' && global.__coverage__) {
  app.get('/coverage', (req, res) => {
    const coverage = {}
    for (const [key, value] of Object.entries(global.__coverage__)) {
      coverage[key] = {
        ...value,
        path: value.path.replace('/overleaf/', ''),
      }
    }
    res.json({ coverage })
  })
}

app.get('/status', (req, res, next) => res.send('CLSI is alive\n'))

Settings.processTooOld = false
if (Settings.processLifespanLimitMs) {
  // Pre-emp instances have a maximum lifespan of 24h after which they will be
  //  shutdown, with a 30s grace period.
  // Spread cycling of VMs by up-to 4.8h _before_ their limit to avoid large
  //  numbers of VMs that are temporarily unavailable (while they reboot).
  Settings.processLifespanLimitMs -=
    Settings.processLifespanLimitMs * (Math.random() / 5)
  const target = new Date(Date.now() + Settings.processLifespanLimitMs)
  ClsiMetrics.lifespanTargetTimestampSeconds.set(target.getTime() / 1000)
  logger.info({ target }, 'Lifespan limited')

  setTimeout(() => {
    logger.info({}, 'shutting down, process is too old')
    Settings.processTooOld = true
  }, Settings.processLifespanLimitMs)
}

function runSmokeTest() {
  if (Settings.processTooOld) return
  const INTERVAL = 30 * 1000
  if (
    smokeTest.lastRunSuccessful() &&
    CompileManager.timeSinceLastSuccessfulCompile() < INTERVAL / 2
  ) {
    logger.debug('skipping smoke tests, got recent successful user compile')
    return setTimeout(runSmokeTest, INTERVAL / 2)
  }
  logger.debug('running smoke tests')
  smokeTest.triggerRun(err => {
    if (err) logger.error({ err }, 'smoke tests failed')
    setTimeout(runSmokeTest, INTERVAL)
  })
}

app.get('/health_check', function (req, res) {
  if (Settings.processTooOld) {
    ClsiMetrics.setHealthCheckStatus('processTooOld')
    // HAProxy shows the reason phrase of a failed check on its stats page.
    res.statusMessage = 'Lifespan limit reached'
    return res.status(500).json({ processTooOld: true })
  }
  if (DiskCleanup.isAnyDiskCriticalLow()) {
    ClsiMetrics.setHealthCheckStatus('diskCritical')
    res.statusMessage = 'Disk critically low'
    return res.status(500).json({ diskCritical: true })
  }
  ClsiMetrics.setHealthCheckStatus(
    smokeTest.lastRunSuccessful() ? 'ok' : 'smokeTest'
  )
  smokeTest.sendLastResult(res)
})

app.get(
  '/smoke_test_force',
  async (req, res, next) => await smokeTest.sendNewResult(res).catch(next)
)

app.use(handleValidationError)

app.use(function (error, req, res, next) {
  if (error instanceof Errors.NotFoundError) {
    logger.debug({ err: error, url: req.url }, 'not found error')
    res.sendStatus(404)
  } else if (error instanceof Errors.InvalidParameter) {
    res.status(400).send(error.message)
  } else if (error.code === 'EPIPE') {
    // inspect container returns EPIPE when shutting down
    res.sendStatus(503) // send 503 Unavailable response
  } else {
    logger.error({ err: error, url: req.url }, 'server error')
    res.sendStatus(error.statusCode || 500)
  }
})

let STATE = 'up'

const loadTcpServer = net.createServer(function (socket) {
  socket.on('error', function (err) {
    if (err.code === 'ECONNRESET') {
      // this always comes up, we don't know why
      return
    }
    logger.err({ err }, 'error with socket on load check')
    socket.destroy()
  })

  if (STATE === 'up' && Settings.internal.load_balancer_agent.report_load) {
    socket.write(`${LoadAgent.getReply()}\n`, 'ASCII')
    socket.end()
  } else {
    socket.write(`${STATE}\n`, 'ASCII')
    socket.end()
  }
})

const loadHttpServer = express()

loadHttpServer.post('/state/up', function (req, res, next) {
  STATE = 'up'
  logger.debug('getting message to set server to down')
  res.sendStatus(204)
})

loadHttpServer.post('/state/down', function (req, res, next) {
  // Only the VM shutdown script calls this. HAProxy shows the text after the
  // '#' next to the DOWN state on its stats page. The '#' must start a word.
  STATE = 'down #shutting down'
  logger.debug('getting message to set server to down')
  res.sendStatus(204)
})

loadHttpServer.post('/state/maint', function (req, res, next) {
  STATE = 'maint'
  logger.debug('getting message to set server to maint')
  res.sendStatus(204)
})

const port = Settings.internal.clsi.port
const host = Settings.internal.clsi.host

const loadTcpPort = Settings.internal.load_balancer_agent.load_port
const loadHttpPort = Settings.internal.load_balancer_agent.local_port

if (import.meta.main) {
  // Called directly

  // handle uncaught exceptions when running in production
  if (Settings.catchErrors) {
    process.removeAllListeners('uncaughtException')
    process.on('uncaughtException', error =>
      logger.error({ err: error }, 'uncaughtException')
    )
  }

  const server = app.listen(port, host, () => {
    logger.debug(`CLSI starting up, listening on ${host}:${port}`)
    if (Settings.smokeTest) {
      runSmokeTest()
    }
  })
  server.on('error', error => {
    logger.fatal({ err: error }, `Error starting CLSI on ${host}:${port}`)
    process.exit(1)
  })

  loadTcpServer.on('error', error => {
    logger.fatal(
      { err: error },
      `Error starting load tcp server on ${loadTcpPort}`
    )
    process.exit(1)
  })
  loadTcpServer.listen(loadTcpPort, host, function () {
    logger.debug(`Load tcp agent listening on load port ${loadTcpPort}`)
  })

  loadHttpServer.on('error', error => {
    logger.fatal(
      { err: error },
      `Error starting load http server on ${loadHttpPort}`
    )
    process.exit(1)
  })
  loadHttpServer.listen(loadHttpPort, host, function () {
    logger.debug(`Load http agent listening on load port ${loadHttpPort}`)
  })
}

export default app
