import { HistoryV1BlobStore } from '@overleaf/editor-core/lib/client'
import historyClient from './HistoryV1Client.mjs'

/**
 * The blob store of a project's history, bound to web's history-v1 client.
 */
class HistoryBlobStore extends HistoryV1BlobStore {
  /**
   * @param {string} historyId
   */
  constructor(historyId) {
    super(historyClient, historyId)
  }
}

export default HistoryBlobStore
