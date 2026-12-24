import pLimit from 'p-limit'
import Settings from '@overleaf/settings'
import Metrics from '@overleaf/metrics'

// The downloads of all syncs on this VM share these slots: under high load, a
// download waits for a slot rather than slowing down all the others.
const limit = pLimit(Settings.maxConcurrentDownloads)

/**
 * @template T
 * @param {() => Promise<T>} download one attempt, its timeout starts with it
 * @return {Promise<T>}
 */
export function limitDownload(download) {
  // p-limit counts a download as pending until it starts it
  const result = limit(() => {
    reportWaiting()
    return download()
  })
  reportWaiting()
  return result
}

function reportWaiting() {
  Metrics.gauge('downloads_waiting', limit.pendingCount)
}
