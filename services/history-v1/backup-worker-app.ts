// Metrics must be initialized before importing anything else
import '@overleaf/metrics/initialize.js'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import express from 'express'
import type { NextFunction, Request, Response } from 'express'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import { healthCheck } from './storage/scripts/backup_worker.mjs'

const app = express()

logger.initialize('history-v1-backup-worker')
Metrics.open_sockets.monitor()
Metrics.injectMetricsRoute(app)
app.use(Metrics.http.monitor(logger))
Metrics.leaked_sockets.monitor(logger)
Metrics.event_loop.monitor(logger)
Metrics.memory.monitor(logger)

app.get('/status', (req, res) => {
  res.send('history-v1-backup-worker is up')
})

app.get('/health_check', (req, res) => {
  res.send('history-v1-backup-worker is alive')
})

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  req.logger.addFields({ err })
  req.logger.setLevel('error')
  next(err)
})

async function triggerGracefulShutdown(server: http.Server, signal: string) {
  logger.info({ signal }, 'graceful shutdown: started shutdown sequence')
  server.close(function () {
    logger.info({ signal }, 'graceful shutdown: closed server')
    setTimeout(() => {
      process.exit(0)
    }, 1000)
  })
}

export async function startApp(port: number): Promise<http.Server> {
  await healthCheck()
  setInterval(() => {
    healthCheck().catch(err => {
      logger.warn({ err }, 'failed to measure the backup queue length')
    })
  }, 30_000).unref()
  const server = http.createServer(app)
  await promisify(server.listen.bind(server, port))()
  const signals = ['SIGINT', 'SIGTERM']
  signals.forEach(signal => {
    process.on(signal, () => triggerGracefulShutdown(server, signal))
  })
  return server
}

// Run this if we're called directly
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const PORT = parseInt(process.env.PORT || '3103', 10)
  await startApp(PORT)
}
