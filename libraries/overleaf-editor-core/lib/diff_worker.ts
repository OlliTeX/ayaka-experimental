/** The worker thread behind DiffWorkerPool: one diff per message. */

import { parentPort } from 'node:worker_threads'
import { computeDiffs } from './compute_diffs.ts'

parentPort?.on(
  'message',
  ({ id, before, after }: { id: number; before: string; after: string }) => {
    try {
      parentPort!.postMessage({ id, diffs: computeDiffs(before, after) })
    } catch (err) {
      parentPort!.postMessage({
        id,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
)
