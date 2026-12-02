import { v4 as uuid } from 'uuid'
import { WordCountData } from '@/features/word-count-modal/components/word-count-data'
import type { SelectedWordCountResult } from '@/features/word-count-modal/utils/count-words-in-selection'
import type {
  WordCountWorkerRequest,
  WordCountWorkerResponse,
} from './word-count.worker'

/**
 * Main-thread client for word-count.worker.ts.
 *
 * Mirrors the ReferenceIndexer worker pattern: a single shared Worker with a
 * Map of request-id → resolver, so many concurrent counts can be in flight
 * and each response is routed back to the caller that issued it.
 */
export class WordCountWorkerClient {
  private worker: Worker
  private resolvers = new Map<
    string,
    {
      resolve: (response: WordCountWorkerResponse) => void
      reject: (error: Error) => void
    }
  >()

  constructor() {
    this.worker = new Worker(
      /* webpackChunkName: "word-count-worker" */
      new URL('./word-count.worker.ts', import.meta.url),
      { type: 'module' },
    )
    this.worker.addEventListener('message', event =>
      this.handleMessage(event),
    )
    this.worker.addEventListener('error', event =>
      this.handleWorkerError(event),
    )
  }

  private handleMessage(event: MessageEvent) {
    const response = event.data as WordCountWorkerResponse
    const entry = this.resolvers.get(response.id)
    if (!entry) return // stale response (e.g. modal closed) — nothing to resolve
    this.resolvers.delete(response.id)
    if (response.type === 'error') {
      entry.reject(new Error(response.error))
    } else {
      entry.resolve(response)
    }
  }

  // An uncaught exception in the worker fires this instead of a message;
  // fail every pending request so callers never hang.
  private handleWorkerError(event: ErrorEvent) {
    const message = event.message ?? 'word-count worker error'
    for (const [id, entry] of this.resolvers) {
      this.resolvers.delete(id)
      entry.reject(new Error(message))
    }
  }

  private request(
    request: WordCountWorkerRequest,
  ): Promise<WordCountWorkerResponse> {
    this.worker.postMessage(request)
    return new Promise((resolve, reject) => {
      this.resolvers.set(request.id, { resolve, reject })
    })
  }

  countFile(
    content: string,
    docPath: string,
    locale?: string,
  ): Promise<WordCountData> {
    return this.request({
      id: uuid(),
      type: 'countFile',
      content,
      docPath,
      locale,
    }).then(response => {
      if (response.type !== 'fileCount') {
        throw new Error('Unexpected word-count worker response')
      }
      return response.result
    })
  }

  countSelection(
    content: string,
    from: number,
    to: number,
    locale?: string,
  ): Promise<SelectedWordCountResult> {
    return this.request({
      id: uuid(),
      type: 'countSelection',
      content,
      from,
      to,
      locale,
    }).then(response => {
      if (response.type !== 'selectionCount') {
        throw new Error('Unexpected word-count worker response')
      }
      return response.result
    })
  }

  terminate() {
    this.worker.terminate()
    this.worker = undefined as unknown as Worker
  }
}

let singleton: WordCountWorkerClient | undefined

/** Lazily create (and reuse) the shared word-count worker client. */
export const getWordCountWorkerClient = (): WordCountWorkerClient => {
  if (!singleton) {
    singleton = new WordCountWorkerClient()
  }
  return singleton
}
