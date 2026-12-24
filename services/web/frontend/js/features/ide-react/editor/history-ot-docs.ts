import OError from '@overleaf/o-error'
import {
  File,
  Operation,
  Snapshot,
  StringFileData,
} from '@overleaf/editor-core'
import type { ReadonlyBlobStore } from '@overleaf/editor-core/lib/types'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import { DOWNLOAD_BLOBS_CONCURRENCY } from '@/infrastructure/project-snapshot'
import { debugConsole } from '@/utils/debugging'
import { HistoryOtDoc, HistoryOtProject } from './history-ot-doc'

/**
 * Dispatched on the window once the client has nothing left to send: the
 * project-wide counterpart of the per-doc `doc:saved`.
 */
export const PROJECT_SAVED_EVENT = 'project:saved'

/**
 * The docs the editor has open on a project whose contents history owns.
 *
 * It opens docs from the snapshot in place of joining them through real-time,
 * and passes the changes the project-level client applies on to the docs they
 * touch. `openDoc` waits for the snapshot and client to attach rather than
 * failing.
 */
export class HistoryOtDocs {
  private attached: Attached | null = null
  private waiting: ((attached: Attached) => void)[] = []
  private readonly open = new Set<HistoryOtDoc>()
  private preloadTimer?: number
  private preloading?: Promise<boolean>

  // eslint-disable-next-line no-useless-constructor
  constructor(
    private readonly blobStore: ReadonlyBlobStore,
    /**
     * Called when content is newly loaded into the snapshot, which is
     * mutated in place, so the file tree can offer docs it could not show
     * before.
     */
    private readonly onContentLoaded: () => void = () => {}
  ) {}

  /** Called once the snapshot has loaded and a client is connected to it. */
  attach(attached: Attached) {
    this.attached = attached
    const waiting = this.waiting
    this.waiting = []
    for (const resolve of waiting) {
      resolve(attached)
    }
  }

  detach() {
    this.attached = null
    this.open.clear()
    if (this.preloadTimer !== undefined) {
      window.clearTimeout(this.preloadTimer)
      this.preloadTimer = undefined
    }
  }

  /**
   * Load every editable doc's content at the end of this tick, so any doc can
   * be opened without a connection. Deferred so that a run of changes (a
   * catch-up) collapses into one pass, and a doc added and deleted within it
   * is never fetched.
   */
  preloadDocsSoon() {
    if (this.preloadTimer !== undefined) return
    this.preloadTimer = window.setTimeout(() => {
      this.preloadTimer = undefined
      void this.preloadDocs()
    }, 0)
  }

  /**
   * Load what `preloadDocsSoon` defers, and answer whether every doc is loaded.
   *
   * Never rejects: a blob that cannot be fetched leaves that doc as it was, to be
   * loaded by whoever opens it, and says nothing about the rest of them.
   */
  async preloadDocs(): Promise<boolean> {
    // a pass of its own, since a running one may be past a file a change has since added -- queued behind that one rather than beside it, where both would fetch the same blob
    const running = this.preloading
    const preloading = (this.preloading = (async () => {
      await running
      return await this.runPreload()
    })())
    try {
      return await preloading
    } finally {
      if (this.preloading === preloading) this.preloading = undefined
    }
  }

  private async runPreload() {
    const { snapshot } = await this.whenAttached()
    let loaded = false
    let complete = true
    // `mapAsync` reads each file when it reaches it, so one a concurrent change
    // removed is skipped.
    await snapshot
      .getFileMap()
      .mapAsync(async (file: File | null | undefined, pathname: string) => {
        if (!file?.isEditable()) return
        try {
          loaded = (await this.loadContent(file)) || loaded
        } catch (error) {
          complete = false
          debugConsole.error(
            OError.tag(error, 'preload doc content', { pathname })
          )
        }
      }, DOWNLOAD_BLOBS_CONCURRENCY)
    // Once per pass: each report re-renders everything that shows what is
    // loaded.
    if (loaded) this.onContentLoaded()
    return complete
  }

  /**
   * Whether this entity's content can be read without asking a server: it has
   * been loaded (see `preloadDocs`), or it is an editable doc still at the
   * empty-content hash.
   */
  hasContentFor(pathname: string): boolean {
    const snapshot = this.attached?.snapshot
    if (!snapshot) return false
    const file = snapshot.getFile(pathname)
    if (!file) return false
    if (file.getContent() != null) return true
    // Every blob store answers the empty-content hash without a fetch (see
    // `SimpleBlobStore.getString`), e.g. a doc created this session that
    // nothing has loaded.
    return file.isEditable() === true && file.getHash() === File.EMPTY_FILE_HASH
  }

  /**
   * Open the doc at this pathname, first loading its content if the snapshot
   * still holds only its hash.
   */
  async openDoc(
    pathname: string,
    globalEditorWatchdogManager: EditorWatchdogManager
  ): Promise<HistoryOtDoc> {
    const { snapshot, project } = await this.whenAttached()
    const { file } = await this.loadEditable(snapshot, pathname)
    const doc = new HistoryOtDoc(
      pathname,
      file,
      project,
      globalEditorWatchdogManager
    )
    // No await between loading the content and registering, so no change can
    // land in between.
    this.open.add(doc)
    return doc
  }

  closeDoc(doc: HistoryOtDoc) {
    this.open.delete(doc)
  }

  /**
   * The pathname to open for a doc id this session was given rather than read from the
   * tree — the one this project kept in local storage as the doc that was open.
   *
   * Every doc in the tree is named by its pathname, so an id from the tree is already
   * one and needs nothing done to it. An id stored before that was so can be the mongo
   * id the snapshot's `v2DocVersions` holds, which is what this turns into a pathname.
   * Undefined for an id the snapshot knows nothing about, a doc deleted since being
   * stored being the ordinary way that happens.
   */
  resolveStoredDocId(storedId: string): string | undefined {
    const snapshot = this.attached?.snapshot
    if (!snapshot) return undefined
    return findPathname(snapshot, storedId)
  }

  /**
   * The doc's text without opening it, e.g. for a download. The content stays
   * loaded in the snapshot for the editor.
   */
  async readDoc(pathname: string): Promise<string> {
    const { snapshot } = await this.whenAttached()
    const { file } = await this.loadEditable(snapshot, pathname)
    // Without tracked deletes, as `HistoryOtDoc.getText`: the text the editor
    // shows and a compile runs on.
    return file.getContent({ filterTrackedDeletes: true })!
  }

  private async loadEditable(
    snapshot: Snapshot,
    pathname: string
  ): Promise<{ pathname: string; file: File }> {
    const file = snapshot.getFile(pathname)
    if (!file) {
      throw new OError('doc is not in the project snapshot', { pathname })
    }
    if (!file.isEditable()) {
      throw new OError('file is not an editable doc', { pathname })
    }
    const loaded = await this.loadContent(file)
    if (!(file.data instanceof StringFileData)) {
      throw new OError('doc did not load as editable content', { pathname })
    }
    if (loaded) this.onContentLoaded()
    return { pathname, file }
  }

  /**
   * Fetch a file's content into the snapshot unless it is there already.
   * Returns whether it fetched, so a caller loading many files reports once.
   */
  private async loadContent(file: File): Promise<boolean> {
    if (file.getContent() != null) return false
    await file.load('eager', this.blobStore)
    return true
  }

  /**
   * Apply a change to the snapshot, and pass it on to the open docs, whether
   * history sent it or this session made it: a file-tree change made here can
   * edit an open doc too.
   *
   * One call because the operations mutate the files the docs read from in
   * place: only before `applyToSnapshot` can a doc capture where it stood,
   * which the editor needs to map a multi-operation batch (see
   * `captureRemoteOpBaseState`).
   */
  applyChange(operations: Operation[], applyToSnapshot: () => void) {
    const baseStates = Array.from(this.open, doc => ({
      doc,
      baseState: doc.captureRemoteOpBaseState(),
    }))
    applyToSnapshot()
    for (const { doc, baseState } of baseStates) {
      doc.receiveRemoteOperations(operations, baseState)
    }
  }

  /**
   * Whether the client holds local work. A project-wide answer, since the
   * client keeps sending while the editor switches between docs.
   */
  hasUnsavedChanges(): boolean {
    return this.attached?.project.hasUnsavedChanges() ?? false
  }

  /** Send what the client is holding now, rather than when its window closes. */
  flush() {
    this.attached?.project.flush()
  }

  /**
   * Dispatch `PROJECT_SAVED_EVENT` once the client has nothing left to send.
   *
   * Sent straight to the window rather than through the open docs: switching
   * docs can leave none open, and what waits on this (a compile held back
   * until history has the work) waits on the project. Listeners re-read the
   * project rather than the event.
   */
  onSaveStateChange(hasUnsavedChanges: boolean) {
    if (hasUnsavedChanges) return
    window.dispatchEvent(new CustomEvent(PROJECT_SAVED_EVENT))
  }

  /** Pass on that the server has answered. See `HistoryOtDoc.onServerAnswer`. */
  onServerAnswer() {
    for (const doc of this.open) {
      doc.onServerAnswer()
    }
  }

  private whenAttached(): Promise<Attached> {
    if (this.attached) {
      return Promise.resolve(this.attached)
    }
    return new Promise(resolve => {
      this.waiting.push(resolve)
    })
  }
}

type Attached = {
  snapshot: Snapshot
  project: HistoryOtProject
}

/**
 * The pathname an id an older session stored stands for, or undefined if the snapshot
 * has no such file.
 *
 * Every doc in the tree is named by its pathname, so this is not how a doc is
 * identified any more: it is the one place an id of the older shape — the mongo id the
 * snapshot's `v2DocVersions` may hold for a doc — is turned into a pathname, for state
 * kept by a session that predates that. See `resolveStoredDocId`.
 *
 * Answered from the snapshot rather than from the file tree, so the two cannot drift
 * apart, and a stale `v2DocVersions` entry — one naming a pathname the file map no
 * longer has — is passed over rather than trusted.
 */
function findPathname(
  snapshot: Snapshot,
  storedId: string
): string | undefined {
  const versioned = snapshot.getV2DocVersions()?.data?.[storedId]?.pathname
  if (versioned !== undefined && snapshot.getFile(versioned)) {
    return versioned
  }
  if (snapshot.getFile(storedId)) {
    return storedId
  }
  return undefined
}
