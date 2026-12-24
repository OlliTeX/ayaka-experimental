/**
 * Diffs on worker threads, so a writer diffing many docs keeps its event loop
 * free. Node-only: not reachable from index.ts, which the browser bundle reads.
 */

import { Worker } from 'node:worker_threads'
import type { Diff } from './diff_match_patch.ts'

type Pending = {
  resolve: (diffs: Diff[]) => void
  reject: (err: Error) => void
}

type Slot = {
  worker: Worker
  pending: Map<number, Pending>
}

const DEFAULT_SIZE = 2

class DiffWorkerPool {
  private readonly size: number
  /** null where no worker is running: not started yet, or exited */
  private readonly slots: Array<Slot | null>
  private nextSlot = 0
  private nextId = 0
  private closed = false

  constructor(size: number) {
    this.size = size
    this.slots = new Array(size).fill(null)
  }

  /** The diff `computeDiffs(before, after)` gives, computed off this thread. */
  diff(before: string, after: string): Promise<Diff[]> {
    if (this.closed) {
      return Promise.reject(new Error('diff worker pool is closed'))
    }
    const index = this.nextSlot++ % this.size
    // Started on demand, so a worker that can't start fails its diffs rather
    // than restarting in a loop.
    const slot = this.slots[index] ?? (this.slots[index] = this.spawn(index))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      slot.pending.set(id, { resolve, reject })
      // Only held while busy, so an idle pool never keeps the process alive.
      slot.worker.ref()
      slot.worker.postMessage({ id, before, after })
    })
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.all(
      this.slots.map(slot => (slot ? slot.worker.terminate() : undefined))
    )
  }

  private spawn(index: number): Slot {
    const worker = new Worker(new URL('./diff_worker.ts', import.meta.url))
    worker.unref()
    const slot: Slot = { worker, pending: new Map() }

    worker.on(
      'message',
      ({
        id,
        diffs,
        error,
      }: {
        id: number
        diffs?: Diff[]
        error?: string
      }) => {
        const pending = slot.pending.get(id)
        slot.pending.delete(id)
        if (slot.pending.size === 0) worker.unref()
        if (pending == null) return
        if (error != null) {
          pending.reject(new Error(error))
        } else {
          pending.resolve(diffs as Diff[])
        }
      }
    )

    let lastError: Error | undefined
    worker.on('error', err => {
      lastError = err
    })
    worker.on('exit', code => {
      const err = lastError ?? new Error(`diff worker exited with code ${code}`)
      for (const { reject } of slot.pending.values()) reject(err)
      slot.pending.clear()
      if (this.slots[index] === slot) this.slots[index] = null
    })

    return slot
  }
}

let pool: DiffWorkerPool | null | undefined

/**
 * The process's pool, created on first use and sized by SYNC_DIFF_WORKERS
 * (default 2); null where that is 0, for diffing inline.
 */
function getDiffWorkerPool(): DiffWorkerPool | null {
  if (pool === undefined) {
    const size = Number.parseInt(
      process.env.SYNC_DIFF_WORKERS ?? String(DEFAULT_SIZE),
      10
    )
    pool = size > 0 ? new DiffWorkerPool(size) : null
  }
  return pool
}

export { DiffWorkerPool, getDiffWorkerPool }
