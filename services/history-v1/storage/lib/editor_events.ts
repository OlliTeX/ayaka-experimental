import os from 'node:os'
import crypto from 'node:crypto'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import type { RawChange } from '@overleaf/editor-core/lib/types.ts'
import { rclientPubsub } from './redis.ts'

/**
 * Publishing applied changes to real-time, which broadcasts them to the
 * project room. The history-ot counterpart of document-updater's
 * RealTimeRedisManager.
 */

const HOST = os.hostname()
const RND = crypto.randomBytes(4).toString('hex')
let COUNT = 0

const PUBLISH_ON_INDIVIDUAL_CHANNELS = Settings.publishOnIndividualChannels

/**
 * Announce a change that was written to the project's history.
 */
export async function announceAppliedChange({
  projectId,
  baseVersion,
  change,
}: {
  /** the mongo project id, which names the channel and the real-time room. Not the history id. */
  projectId: string
  /** the version the change was applied at */
  baseVersion: number
  /** the change in raw form, after any rebase */
  change: RawChange
}): Promise<void> {
  const message = {
    project_id: projectId,
    message: 'historyOtUpdateApplied',
    // A unique message id, for real-time's event-order checking.
    _id: `hv1:${HOST}:${RND}-${COUNT++}`,
    baseVersion,
    change,
  }

  const blob = JSON.stringify(message)
  metrics.summary('redis.publish.history-ot-applied', blob.length, {
    path: 'editor-events',
  })

  const channel = PUBLISH_ON_INDIVIDUAL_CHANNELS
    ? `editor-events:${projectId}`
    : 'editor-events'

  try {
    await rclientPubsub.publish(channel, blob)
  } catch (err) {
    // The change is already in history, and clients recover from their own
    // response or a reconnect, so only report the failure.
    metrics.inc('history_ot_announce_failed')
    logger.error(
      { err, projectId, baseVersion },
      'failed to announce applied history-ot change'
    )
  }
}
