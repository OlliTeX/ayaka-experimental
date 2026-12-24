import EventEmitter from 'events'
import {
  EditFileOperation,
  EditOperation,
  File,
  MoveFileOperation,
  Operation,
  StringFileData,
  TrackedChangeList,
} from '@overleaf/editor-core'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import type { EditorFacade } from '@/features/source-editor/extensions/realtime'
import type { ShareJsOperation } from '@/features/ide-react/editor/types/document'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'
import type { OTType } from './share-js-doc'

/**
 * One doc of a project whose contents history owns, read and written through
 * the project snapshot: the counterpart of `ShareJsDoc`.
 *
 * It has no OT of its own (the project-level client transforms and applies
 * every operation), so it only wraps edits as `EditFileOperation`s and hands
 * remote ones to the editor. It is its own share doc (`_doc`), exposing the
 * same `StringFileData` as the per-doc history-OT path, so the editor
 * extensions and the review panel work unchanged.
 */
export class HistoryOtDoc extends EventEmitter {
  readonly otType = 'history-ot' as const

  /** Set by the CodeMirror integration while it is attached. */
  detach_cm6?: () => void

  /**
   * Whether edits are being tracked. Read by the container; the editor keeps its own
   * copy, which is what actually marks up the operations.
   */
  track_changes = false

  private readonly editorWatchdogManager: EditorWatchdogManager
  private detachEditorWatchdogManager: (() => void) | null = null

  constructor(
    /**
     * The doc's pathname, which is also its id. Mutable: a rename moves the
     * doc, and later operations must address the file where it now is.
     */
    private pathname: string,
    private readonly file: File,
    private readonly project: HistoryOtProject,
    globalEditorWatchdogManager: EditorWatchdogManager
  ) {
    super()
    this.editorWatchdogManager = new EditorWatchdogManager({
      parent: globalEditorWatchdogManager,
    })
  }

  get doc_id() {
    return this.pathname
  }

  get _doc() {
    return this
  }

  getPathname() {
    return this.pathname
  }

  /**
   * The doc's content, tracked changes and comments, read through the file on
   * each access so it answers from what the project-level client has applied.
   */
  get snapshot(): StringFileData {
    return this.file.data as StringFileData
  }

  getText() {
    return this.snapshot.getContent({ filterTrackedDeletes: true })
  }

  getSnapshot() {
    return this.getText()
  }

  getType(): OTType {
    return 'history-ot'
  }

  getTrackedChanges(): TrackedChangeList {
    return this.snapshot.getTrackedChanges()
  }

  /** The project version, which is the only version a doc has here. */
  getVersion() {
    return this.project.getVersion()
  }

  /**
   * Submit local edits: text operations from the editor, comment and
   * tracked-change operations from the review panel. A set that does not
   * apply to the snapshot is emitted as an error rather than sent, as the
   * editor is then showing content the snapshot lacks.
   */
  submitOp(operations: EditOperation[]) {
    const change = operations.map(operation =>
      Operation.editFile(this.pathname, operation)
    )
    const hadRanges = hasRanges(this.snapshot)
    try {
      this.project.submit(change)
    } catch (error) {
      this.emit('error', error)
      return
    }
    this.emitRangesDirty(hadRanges)
    this.emit('change', operations)
  }

  /**
   * Update the doc from a change it did not make itself: another client's, or
   * a file-tree change made here, such as an overwrite. The operations are
   * already applied to this doc's file, so this only tells the editor and
   * follows a move. A removal is not handled here; the editor leaves a deleted
   * doc on `docs:renamed`.
   */
  receiveRemoteOperations(operations: Operation[], baseState: StringFileData) {
    // Use the values from before snapshot was mutated
    const hadRanges = hasRanges(baseState)
    const edits: EditOperation[] = []
    for (const operation of operations) {
      if (operation instanceof EditFileOperation) {
        if (operation.getPathname() === this.pathname) {
          edits.push(operation.getOperation())
        }
      } else {
        // In the same pass: a change that moves and edits a file names it
        // where it was at that point.
        this.followMove(operation)
      }
    }
    if (edits.length === 0) return
    this.emit('remoteop', edits, baseState)
    this.emitRangesDirty(hadRanges)
    this.emit('change', edits)
  }

  /**
   * Where this doc stood before a change it did not make is applied to the
   * snapshot.
   *
   * The editor maps a multi-edit batch (`[TextOp, AddComment, TextOp]`, since
   * comment and text operations do not compose) from the state before it. The
   * operations mutate this doc's file in place, so that state is copied first.
   * The content string is shared, as an edit replaces it rather than changing
   * it.
   */
  captureRemoteOpBaseState(): StringFileData {
    return StringFileData.fromRaw(this.snapshot.toRaw())
  }

  private followMove(operation: Operation) {
    if (
      operation instanceof MoveFileOperation &&
      !operation.isRemoveFile() &&
      operation.getPathname() === this.pathname
    ) {
      debugConsole.log(
        `[historyOt] open doc moved to ${operation.getNewPathname()}`
      )
      const previous = this.pathname
      this.pathname = operation.getNewPathname()
      this.emit('renamed', previous, this.pathname)
    }
  }

  /**
   * Tell the review panel to re-read tracked changes and comments. The file is
   * changed in place, so before and after cannot be compared: a doc that has
   * ranges, or has just lost its last, reports every change. The listener is
   * throttled.
   */
  private emitRangesDirty(hadRanges: boolean) {
    if (hadRanges || hasRanges(this.snapshot)) {
      this.emit('ranges:dirty')
    }
  }

  /**
   * The server has answered a change of ours, whatever it said. Feeds the edit
   * watchdog, which would otherwise never see a saved state during continuous
   * typing.
   */
  onServerAnswer() {
    this.editorWatchdogManager.onAck()
  }

  /**
   * Whether the client holds no local work, for the unsaved-changes UI.
   * Callers threshold on how long work has waited, via the two accessors
   * below.
   */
  pollSavedStatus() {
    return !this.project.hasUnsavedChanges()
  }

  hasBufferedOps() {
    return this.project.hasUnsavedChanges()
  }

  /** When the work now on its way to history was submitted, or null while none is. */
  getInflightOpCreatedAt() {
    return this.project.getOutstandingSince()
  }

  /** When the oldest work still to be sent was submitted, or null while there is none. */
  getPendingOpCreatedAt() {
    return this.project.getPendingSince()
  }

  /**
   * Always undefined: local operations live in the project-level client, in
   * history's form.
   */
  getInflightOp(): ShareJsOperation | undefined {
    return undefined
  }

  getPendingOp(): ShareJsOperation | undefined {
    return undefined
  }

  getRecentAck() {
    // A sharejs question about a sharejs buffer. `pollSavedStatus` does not ask it.
    return false
  }

  setTrackChangesUserId(userId: string | null) {
    this.track_changes = userId != null
  }

  attachToCM6(cm6: EditorFacade) {
    this.detachEditorWatchdogManager =
      this.editorWatchdogManager.attachToEditor(cm6)
    cm6.attachShareJs(this, getMeta('ol-maxDocLength'))
  }

  detachFromCM6() {
    if (this.detachEditorWatchdogManager) {
      this.detachEditorWatchdogManager()
      this.detachEditorWatchdogManager = null
    }
    if (this.detach_cm6) {
      this.detach_cm6()
    }
  }

  /**
   * Send the held edits now rather than at the end of the debounce window.
   * That window exists only to coalesce typing, and would otherwise hold up a
   * caller waiting for the doc to be saved.
   */
  flushPendingOps() {
    this.project.flush()
  }

  /**
   * A no-op: the operations the container would drop after an error belong to
   * the project client, which lets go of them when it stops.
   */
  clearInflightAndPendingOps() {}

  /**
   * A no-op: the project client catches up and resends its outstanding change
   * on reconnect.
   */
  updateConnectionState() {}
}

function hasRanges(data: StringFileData) {
  return data.getTrackedChanges().length > 0 || data.getComments().length > 0
}

/**
 * The project-level history-OT client and snapshot, as a doc needs them.
 */
export type HistoryOtProject = {
  /**
   * Apply the operations to the project snapshot and submit them to history.
   *
   * Throws if they do not apply to the snapshot, or if the client has already given
   * up: in both cases the operations have not been sent and never will be.
   */
  submit: (operations: Operation[]) => void
  /** Send what the client is holding now, rather than when its window closes. */
  flush: () => void
  /** The project version the client has reached. */
  getVersion: () => number
  /** Whether any local work is still on its way to history. */
  hasUnsavedChanges: () => boolean
  /** When the work now in flight was submitted, or null while none is. */
  getOutstandingSince: () => number | null
  /** When the oldest work still to be sent was submitted, or null while none is. */
  getPendingSince: () => number | null
}
