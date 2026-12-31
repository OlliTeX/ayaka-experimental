import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'

// Must exceed readinessProbe (periodSeconds * failureThreshold), so that
// Kubernetes stops routing here before the listener closes. Closing first
// would turn resets into connection refusals.
const TRAFFIC_DRAIN_DELAY_IN_MS = Settings.gracefulShutdownDelayInMs

// Both delays together must stay under terminationGracePeriodSeconds.
const CONNECTION_DRAIN_TIMEOUT_IN_MS = Settings.gracefulShutdownTimeoutInMs

let shuttingDown = false
let shutDownTime = 0

export function isShuttingDown() {
  return shuttingDown
}

export function timeSinceShutdown() {
  return Date.now() - shutDownTime
}

function exitAfterFlushingLogs() {
  setTimeout(() => {
    process.exit()
  }, 100)
}

export function handleShutdownSignal(server, signal) {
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

export function listenForShutdownSignal(server) {
  process.on('SIGTERM', signal => handleShutdownSignal(server, signal))
}
