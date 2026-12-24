import Metrics from '@overleaf/metrics'
import logger from '@overleaf/logger'
import type { EventEmitter } from 'node:events'
import { getEndDateForRPO, objectIdFromDate } from './utils.ts'
import { db } from '../storage/lib/mongodb.ts'

const projectsCollection = db.collection('projects')

export async function measurePendingChangesBeforeTime(
  beforeTime: Date
): Promise<void> {
  const pendingChangeCount = await projectsCollection.countDocuments({
    'overleaf.backup.pendingChangeAt': {
      $lt: beforeTime,
    },
  })

  Metrics.gauge('backup_verification_pending_changes', pendingChangeCount)
}

export async function measureNeverBackedUpProjects(
  graceTime: Date
): Promise<void> {
  const neverBackedUpCount = await projectsCollection.countDocuments({
    'overleaf.backup.lastBackedUpVersion': null,
    _id: { $lt: objectIdFromDate(graceTime) },
  })
  Metrics.gauge('backup_verification_never_backed_up', neverBackedUpCount)
}

export async function measureRpoMetrics() {
  await measurePendingChangesBeforeTime(getEndDateForRPO(2))
  await measureNeverBackedUpProjects(getEndDateForRPO(2))
  Metrics.gauge(
    'backup_verification_rpo_last_success_timestamp_seconds',
    Date.now() / 1000
  )
}

export function loopRpoMetrics(shutdownEmitter: EventEmitter): void {
  let shuttingDown = false
  let timer: NodeJS.Timeout

  const schedule = () => {
    timer = setTimeout(async () => {
      try {
        await measureRpoMetrics()
      } catch (err) {
        logger.warn({ err }, 'failed to measure RPO metrics')
      }
      if (!shuttingDown) schedule()
    }, 30_000)
    timer.unref()
  }

  shutdownEmitter.once('shutdown', () => {
    shuttingDown = true
    clearTimeout(timer)
  })
  schedule()
}
