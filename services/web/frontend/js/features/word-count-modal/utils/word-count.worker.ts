/**
 * Web Worker that performs word counting off the editor's main thread.
 *
 * Both the "current file" count (countWordsInContent) and the "selection"
 * count (countWordsInSelection) parse with the lezer LaTeX grammar and run
 * Intl.Segmenter over the text — heavy enough to jank the UI on large files.
 * Running them here keeps the main thread responsive.
 *
 * The worker only ever receives plain data (strings, numbers) and returns
 * plain data, so nothing that cannot survive structured clone crosses the
 * postMessage boundary. The Intl.Segmenter instances are created INSIDE the
 * worker (they are not serialisable and must not be passed in).
 *
 * Spawned by word-count-worker-client.ts with the same
 * `new Worker(new URL('./word-count.worker.ts', import.meta.url))` pattern
 * used by references.worker.ts / latex-linter.worker.ts.
 */
import { WordCountData } from '@/features/word-count-modal/components/word-count-data'
import { SelectedWordCountResult } from '@/features/word-count-modal/utils/count-words-in-selection'
import { countWordsInContent } from '@/features/word-count-modal/utils/count-words-in-file'
import { countWordsInSelection } from '@/features/word-count-modal/utils/count-words-in-selection'
import { createSegmenters } from '@/features/word-count-modal/utils/segmenters'
import { createSentenceSegmenter } from '@/features/word-count-modal/utils/sentence-segmenter'

export type WordCountWorkerRequest =
  | {
      id: string
      type: 'countFile'
      content: string
      docPath: string
      locale?: string
    }
  | {
      id: string
      type: 'countSelection'
      content: string
      from: number
      to: number
      locale?: string
    }

export type WordCountWorkerResponse =
  | { id: string; type: 'fileCount'; result: WordCountData }
  | { id: string; type: 'selectionCount'; result: SelectedWordCountResult }
  | { id: string; type: 'error'; error: string }

self.addEventListener('message', (event: MessageEvent) => {
  const message = event.data as WordCountWorkerRequest
  const id = message.id
  try {
    if (message.type === 'countFile') {
      const result = countWordsInContent(
        message.content,
        message.docPath,
        createSegmenters(message.locale),
      )
      self.postMessage({ id, type: 'fileCount', result })
    } else if (message.type === 'countSelection') {
      const locale = message.locale
      const result = countWordsInSelection(
        message.content,
        { from: message.from, to: message.to },
        createSegmenters(locale),
        createSentenceSegmenter(locale),
      )
      self.postMessage({ id, type: 'selectionCount', result })
    } else {
      self.postMessage({
        id,
        type: 'error',
        error: `Unknown word-count message type: ${(message as { type: string }).type}`,
      })
    }
  } catch (err) {
    // A thrown error inside the worker would otherwise be swallowed as an
    // uncaught worker error; surface it to the caller as a typed response so
    // the modal can show its error state instead of hanging.
    self.postMessage({
      id,
      type: 'error',
      error: err instanceof Error ? err.message : String(err),
    })
  }
})
