/**
 * Retrying and counting for the requests this client makes. Only server and
 * transport errors are retried, as history-v1 is internal and not rate limited.
 */

import timersPromises from 'node:timers/promises'
// Peer dependencies, so the consumer's copies are used: a second copy of
// @overleaf/metrics would register metric names twice, and the consumer's
// initialize() is what labels metrics with the app.
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'

// Short retries: callers are waiting users or sync pipelines, and backing off
// does not reduce the number of attempts an overloaded history-v1 sees.
const MAX_RETRIES = 3
const RETRY_DELAY_MS = 100

/** The service every request here goes to, as the metrics and logs name it. */
export const SERVICE = 'history-v1'

/**
 * The parts of a thrown value the checks below read. A failed response arrives
 * wrapped in fetch-utils' RequestFailedError, which carries the Response; a
 * transport error carries no status, only a name and, for node's own errors, a
 * string code.
 */
type RequestError = {
  name?: string
  code?: string
  status?: number
  response?: { status?: number }
}

/**
 * The HTTP status a failed request came back with, or undefined when it never
 * got a response.
 */
export function getStatus(err: unknown): number | undefined {
  const failed = err as RequestError
  return failed?.status ?? failed?.response?.status
}

/**
 * True for known transport-level errors: AbortError, node SystemErrors (which
 * carry a string `code` such as 'ECONNRESET') and FetchError. Deliberately not
 * true for programming errors — a TypeError is a bug to surface, not a request
 * to repeat.
 */
export function isTransportError(err: unknown): boolean {
  const failed = err as RequestError
  if (failed?.name === 'AbortError') return true
  if (typeof failed?.code === 'string') return true
  if (failed?.name === 'FetchError') return true
  return false
}

export function isRetryableError(err: unknown): boolean {
  const status = getStatus(err)
  if (status == null || !Number.isInteger(status)) {
    return isTransportError(err)
  }
  return status >= 500 && status < 600
}

function getStatusLabel(err: unknown): string {
  const status = getStatus(err)
  return Number.isInteger(status) ? String(status) : 'transport_error'
}

/**
 * Run fn, retrying server and transport errors with exponential backoff and
 * throwing anything else straight away. Retried failures are logged and
 * counted here, since the caller never sees them.
 *
 * @param operation - names the request in log lines and on the counter
 * @param signal - stops further retries once aborted
 */
export async function withRetry<T>(
  operation: string,
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      // Not retried, so the caller gets the error and reports it.
      if (!isRetryableError(err)) throw err
      if (attempt >= MAX_RETRIES) throw err
      if (signal?.aborted) throw err

      const retryInMs = RETRY_DELAY_MS * 2 ** (attempt - 1)
      metrics.inc('outgoing_request_retries_total', 1, {
        service: SERVICE,
        operation,
        status: getStatusLabel(err),
      })
      logger.warn(
        {
          err,
          service: SERVICE,
          operation,
          attempt,
          maxRetries: MAX_RETRIES,
          retryInMs,
        },
        'outgoing request failed, retrying'
      )
      await timersPromises.setTimeout(retryInMs, undefined, { signal })
    }
  }
}

/**
 * Count one outgoing attempt by its outcome, and rethrow whatever it threw.
 */
export async function instrumentedRequest<T>(
  operation: string,
  fn: () => Promise<T>
): Promise<T> {
  try {
    const result = await fn()
    metrics.inc('outgoing_requests_total', 1, {
      service: SERVICE,
      operation,
      status: 'ok',
    })
    return result
  } catch (err) {
    metrics.inc('outgoing_requests_total', 1, {
      service: SERVICE,
      operation,
      status: getStatusLabel(err),
    })
    throw err
  }
}
