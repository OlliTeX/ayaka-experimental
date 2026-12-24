// @ts-check

import _ from 'lodash'
import settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import Path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fetchJson, RequestFailedError } from '@overleaf/fetch-utils'
import Errors from './Errors.js'

/**
 * @import { RawChange } from '@overleaf/editor-core/lib/types'
 */

const { CodedError, NullBytesInOpError, UpdateTooLargeError } = Errors

const ALLOWED_CHANGE_KEYS = ['operations', 'timestamp', 'v2Authors', 'origin']

/**
 * Submit one change from an editor client to history-v1.
 *
 * The whole call, retries included, is bounded by one deadline, since the
 * frontend resends after the same interval. Only network errors are retried,
 * which is safe because history-v1 recognises a change it already applied.
 *
 * @param {string} historyId
 * @param {string} projectId - the mongo id, for the editor-events channel
 * @param {number} baseVersion
 * @param {RawChange} change
 * @return {Promise<{status: string, latestVersion: number, change?: RawChange}>}
 *   `change` is the change as written, after any rebase, for `applied` and `dedupe`
 */
async function applyChange(historyId, projectId, baseVersion, change) {
  const body = {
    projectId,
    baseVersion,
    change: _.pick(change, ALLOWED_CHANGE_KEYS),
  }

  const json = JSON.stringify(body)
  // JSON.stringify escapes NUL, so a raw one here means memory corruption
  // upstream. Fail loudly rather than store it.
  if (json.indexOf('\0') !== -1) {
    throw new NullBytesInOpError(json)
  }
  if (json.length > settings.maxUpdateSize) {
    throw new UpdateTooLargeError(json.length)
  }

  const url = new URL(settings.apis.historyv1.url)
  url.pathname = Path.posix.join(
    url.pathname,
    'projects',
    String(historyId),
    'changes',
    'apply'
  )

  const deadline = Date.now() + settings.applyHistoryOtTimeoutMs
  let attempt = 0
  while (true) {
    attempt++
    const context = { historyId, projectId, baseVersion, attempt }
    const remaining = deadline - Date.now()
    if (remaining <= 0) {
      throw new CodedError(
        'timeout submitting change to history',
        'HistoryTimeout',
        context
      )
    }

    try {
      return await fetchJson(url, {
        method: 'POST',
        signal: AbortSignal.timeout(remaining),
        basicAuth: {
          user: settings.apis.historyv1.user,
          password: settings.apis.historyv1.pass,
        },
        json: body,
      })
    } catch (error) {
      if (error instanceof RequestFailedError) {
        // history-v1 answered. Retrying cannot change the answer.
        const { status } = error.response
        context.status = status
        if (status === 409) {
          throw new CodedError(
            'history has moved on',
            'HistoryResyncNeeded',
            context,
            error
          )
        } else if (status === 422) {
          throw new CodedError(
            'change rejected by history',
            'InvalidChange',
            context,
            error
          )
        } else if (status === 404) {
          throw new CodedError(
            'project not found in history',
            'ProjectNotFound',
            context,
            error
          )
        }
        // Coded like the rest: this is the one code the frontend resends.
        throw new CodedError(
          'history is unavailable',
          'HistoryUnavailable',
          context,
          error
        )
      }

      if (Date.now() >= deadline) {
        metrics.inc('history_ot_apply_change_timeout')
        throw new CodedError(
          'timeout submitting change to history',
          'HistoryTimeout',
          context,
          error instanceof Error ? error : undefined
        )
      }
      metrics.inc('history_ot_apply_change_retry')
      logger.warn(
        { err: error, ...context },
        'retrying change submission to history after network error'
      )
      await _backoff(attempt, deadline)
    }
  }
}

// ECONNREFUSED comes back in about a millisecond, so without a wait the loop
// would spin, logging each attempt, for the whole deadline.
const RETRY_DELAY_MIN_MS = 100
const RETRY_DELAY_MAX_MS = 1000

/**
 * Wait before the next attempt, never past the deadline the caller is bounded by.
 *
 * @param {number} attempt the attempt that just failed, from 1
 * @param {number} deadline epoch ms
 */
async function _backoff(attempt, deadline) {
  const delay = Math.min(
    RETRY_DELAY_MIN_MS * 2 ** (attempt - 1),
    RETRY_DELAY_MAX_MS,
    Math.max(0, deadline - Date.now())
  )
  if (delay > 0) await setTimeout(delay)
}

export default {
  applyChange,
}
