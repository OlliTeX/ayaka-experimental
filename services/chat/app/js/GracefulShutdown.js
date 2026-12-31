import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import { mongoClient } from './mongodb.js'

let shuttingDown = false

export function isShuttingDown() {
  return shuttingDown
}

export function handleShutdownSignal(server, signal) {
  if (shuttingDown) {
    logger.warn({ signal }, 'already shutting down, ignoring signal')
    return
  }
  shuttingDown = true
  logger.info({ signal }, 'starting graceful shutdown')

  setTimeout(() => {
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      logger.err({ signal }, 'graceful shutdown timed out')
      server.closeAllConnections()
      setTimeout(() => process.exit(1), 100)
    }, Settings.gracefulShutdownTimeoutInMs)

    server.close(async err => {
      try {
        if (err) throw err
        await mongoClient.close()
        if (timedOut) return
        clearTimeout(timeout)
        logger.info({ signal }, 'graceful shutdown complete')
        setTimeout(() => process.exit(0), 100)
      } catch (err) {
        if (timedOut) return
        clearTimeout(timeout)
        logger.err({ err, signal }, 'graceful shutdown failed')
        setTimeout(() => process.exit(1), 100)
      }
    })
    server.closeIdleConnections()
  }, Settings.gracefulShutdownDelayInMs)
}

export function listenForShutdownSignal(server) {
  process.on('SIGTERM', signal => handleShutdownSignal(server, signal))
}
