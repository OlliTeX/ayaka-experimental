// Migrated from static methods of Document in Document.js

import {
  DocumentContainer,
  getShareJsOpSize,
} from '@/features/ide-react/editor/document-container'
import { debugConsole } from '@/utils/debugging'
import { Socket } from '@/features/ide-react/connection/types/socket'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import {
  HistoryOtDocs,
  PROJECT_SAVED_EVENT,
} from '@/features/ide-react/editor/history-ot-docs'

export class OpenDocuments {
  private openDocs = new Map<string, DocumentContainer>()

  constructor(
    private readonly socket: Socket,
    private readonly globalEditorWatchdogManager: EditorWatchdogManager,
    private readonly events: IdeEventEmitter,
    // Set only for a project whose docs live in the history system, where a doc is
    // taken from the project snapshot rather than joined; see DocumentContainer.
    private readonly historyOtDocs?: HistoryOtDocs
  ) {}

  getDocument(docId: string) {
    // Try to clean up existing docs before reopening them. If the doc has no
    // buffered ops then it will be deleted by _cleanup() and a new instance
    // of the document created below. This prevents us trying to follow the
    // joinDoc:existing code path on an existing doc that doesn't have any
    // local changes and getting an error if its version is too old.
    if (this.openDocs.has(docId)) {
      debugConsole.log(
        `[getDocument] Cleaning up existing document instance for ${docId}`
      )
      this.openDocs.get(docId)?.cleanUp()
    }
    if (!this.openDocs.has(docId)) {
      debugConsole.log(
        `[getDocument] Creating new document instance for ${docId}`
      )
      this.createDoc(docId)
    } else {
      debugConsole.log(
        `[getDocument] Returning existing document instance for ${docId}`
      )
    }
    return this.openDocs.get(docId)
  }

  getUnsavedOpsSize() {
    const docs = this.unsavedDocs()
    let pendingOpsLength = 0
    let inflightOpsLength = 0
    let pendingChars = 0
    let inflightChars = 0
    for (const doc of docs) {
      const pendingOp = doc.getPendingOp()
      const inFlightOp = doc.getInflightOp()
      pendingOpsLength += pendingOp?.length || 0
      inflightOpsLength += inFlightOp?.length || 0
      pendingChars += pendingOp ? getShareJsOpSize(pendingOp) : 0
      inflightChars += inFlightOp ? getShareJsOpSize(inFlightOp) : 0
    }
    return {
      pendingOpsLength,
      inflightOpsLength,
      pendingChars,
      inflightChars,
    }
  }

  // performance.now() timeline, matching the unsaved-docs alert
  getOldestUnsavedOpCreatedAt(): number | null {
    let oldest: number | null = null
    for (const doc of this.unsavedDocs()) {
      const createdAt =
        doc.getInflightOpCreatedAt() ?? doc.getPendingOpCreatedAt()
      if (createdAt != null && (oldest === null || createdAt < oldest)) {
        oldest = createdAt
      }
    }
    return oldest
  }

  private createDoc(docId: string) {
    const doc = new DocumentContainer(
      docId,
      this.socket,
      this.globalEditorWatchdogManager,
      this.events,
      this.detachDoc.bind(this),
      this.rekeyDoc.bind(this),
      this.historyOtDocs
    )
    this.openDocs.set(docId, doc)
  }

  /**
   * Hold a doc under the id a rename gave it; otherwise opening it by its new
   * name would build a second container.
   */
  private rekeyDoc(previousId: string, docId: string, doc: DocumentContainer) {
    if (this.openDocs.get(previousId) !== doc) return
    debugConsole.log(`[rekey] Document (${previousId}) is now (${docId})`)
    this.openDocs.delete(previousId)
    this.openDocs.set(docId, doc)
  }

  detachDoc(docId: string, doc: DocumentContainer) {
    if (this.openDocs.get(docId) === doc) {
      debugConsole.log(
        `[detach] Removing document with ID (${docId}) from openDocs`
      )
      this.openDocs.delete(docId)
    } else {
      // It's possible that this instance has error, and the doc has been reloaded.
      // This creates a new instance in Document.openDoc with the same id. We shouldn't
      // clear it because it's not this instance.
      debugConsole.log(
        `[_cleanUp] New instance of (${docId}) created. Not removing`
      )
    }
  }

  hasUnsavedChanges() {
    // A history project's unsent work is the project client's, held whether
    // or not a doc is open.
    if (this.historyOtDocs?.hasUnsavedChanges()) {
      return true
    }
    for (const doc of this.openDocs.values()) {
      if (doc.hasBufferedOps()) {
        return true
      }
    }
    return false
  }

  flushAll() {
    this.historyOtDocs?.flush()
    for (const doc of this.openDocs.values()) {
      doc.flush()
    }
  }

  unsavedDocs() {
    const docs = []
    for (const doc of this.openDocs.values()) {
      if (!doc.pollSavedStatus()) {
        docs.push(doc)
      }
    }
    return docs
  }

  async awaitBufferedOps(signal: AbortSignal) {
    if (this.hasUnsavedChanges()) {
      const { promise, resolve } = Promise.withResolvers<void>()

      let resolved = false

      const stopListening = () => {
        window.removeEventListener('doc:saved', listener)
        window.removeEventListener(PROJECT_SAVED_EVENT, listener)
      }

      const listener = () => {
        if (!this.hasUnsavedChanges()) {
          debugConsole.log('saved')
          stopListening()
          resolved = true
          resolve()
        }
      }

      window.addEventListener('doc:saved', listener)
      window.addEventListener(PROJECT_SAVED_EVENT, listener)

      signal.addEventListener('abort', () => {
        if (!resolved) {
          debugConsole.log('aborted')
          stopListening()
          resolve()
        }
      })

      this.flushAll()

      await promise
    }
  }
}
