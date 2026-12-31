import {
  createContext,
  FC,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AddCommentOperation,
  Change,
  chooseRootDoc,
  DeleteCommentOperation,
  EditFileOperation,
  isDocumentMetadata,
  rootDocCandidate,
  MoveFileOperation,
  Operation,
  SetCommentStateOperation,
  Snapshot,
} from '@overleaf/editor-core'
import { useTranslation } from 'react-i18next'
import type { RawLoadedChange } from '@overleaf/editor-core/lib/types'
import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import {
  fetchRawChangesSince,
  ProjectFiles,
  SimpleBlobStore,
  VersionOutsideCurrentChunkError,
} from '@/infrastructure/project-snapshot'
import { debugConsole } from '@/utils/debugging'
import { useConnectionContext } from './connection-context'
import { useIdeReactContext } from './ide-react-context'
import { useModalsContext } from './modals-context'
import {
  type AbandonedWork,
  type BlobCache,
  ensurePersistence,
} from '@/infrastructure/offline-mode'
import { HistoryOtDocs } from '../editor/history-ot-docs'
import { HistoryOtProjectClient } from '../editor/history-ot-project-client'
import {
  AppliedMessage,
  connectAbandonedWorkClient,
  connectHistoryOtProjectClient,
  deliverApplied,
} from '../editor/history-ot-project-connection'
import {
  addedLocalFolder,
  emptyLocalFolders,
  keptLocalFolders,
  LocalFolderMove,
  movedLocalFolders,
} from '@/features/file-tree/util/local-folders'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'
import { useDetachContext } from '@/shared/context/detach-context'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import { Folder } from '../../../../../types/folder'
import {
  followRenamedDocPositions,
  migrateStoredDocPositions,
} from '@/features/source-editor/utils/stored-doc-position'

export const StubSnapshotUtils = {
  SnapshotUpdater: class SnapshotUpdater {
    // unused vars kept to document the interface
    constructor(
      readonly projectId: string,
      blobs: BlobCache
    ) {}
    refresh(): Promise<{ snapshot: Snapshot; snapshotVersion: number }> {
      throw new Error('not implemented')
    }

    abort(): void {
      throw new Error('not implemented')
    }
  },
  // unused vars kept to document the interface
  buildFileTree(snapshot: Snapshot): Folder {
    throw new Error('not implemented')
  },
  // unused vars kept to document the interface
  createFolder(id: string, name: string): Folder {
    throw new Error('not implemented')
  },
}

const { SnapshotUpdater } =
  (importOverleafModules('snapshotUtils')[0]
    ?.import as typeof StubSnapshotUtils) || StubSnapshotUtils

export type SnapshotLoadingState = '' | 'loading' | 'error'

/** How long to wait before repeating a bootstrap that failed, and the ceiling. */
const BOOTSTRAP_RETRY_MIN = 1_000
const BOOTSTRAP_RETRY_MAX = 30_000

type AttachedClient = {
  client: HistoryOtProjectClient
  detach: () => void
}

/**
 * Apply local operations to the snapshot in order. Throws on any it cannot
 * apply, so work the snapshot cannot take is never sent.
 */
function applyOperations(snapshot: Snapshot, operations: Operation[]) {
  for (const operation of operations) {
    operation.applyTo(snapshot)
  }
}

export function changesComments(operations: Operation[]) {
  return operations.some(operation => {
    if (!(operation instanceof EditFileOperation)) {
      return false
    }
    const edit = operation.getOperation()
    return (
      edit instanceof AddCommentOperation ||
      edit instanceof DeleteCommentOperation ||
      edit instanceof SetCommentStateOperation
    )
  })
}

export const SnapshotContext = createContext<
  | {
      /**
       * The project version at the snapshot's last file-tree change. Doc
       * edits advance the project without moving this, to keep keystrokes out
       * of React state; the history-OT client holds the current version.
       */
      snapshotVersion: number
      snapshot?: Snapshot
      /**
       * The project's files read from the live snapshot, with the reads
       * `ProjectSnapshot` offers over a fetched copy. Undefined until the
       * snapshot has bootstrapped, and where the file tree is not history's.
       */
      liveFiles?: ProjectFiles
      snapshotLoadingState: SnapshotLoadingState
      /**
       * Bumped when the snapshot's files are changed in place. Depend on it
       * as well as `snapshot`, which is mutated rather than replaced. The open
       * doc's edits, and remote changes made only of edits, do not bump it.
       */
      snapshotRevision: number
      /**
       * Bumped when content is loaded into the snapshot's files, so that
       * `HistoryOtDocs.hasContentFor` is asked again.
       */
      docContentRevision: number
      /**
       * Bumped when a comment in the snapshot is added, deleted, resolved or
       * reopened, by this client or another.
       */
      commentRevision: number

      fileTreeFromHistory: boolean
      setFileTreeFromHistory: (v: boolean) => void
      /**
       * Whether this project's file tree is owned by the history system, i.e. the
       * snapshot advances over the socket and can be written to with
       * `applyHistoryOtChange`.
       */
      historyOt: boolean
      /**
       * Whether the snapshot has bootstrapped and the docs read from it.
       * Until then the file tree is an empty stub root folder, so nothing
       * should look for a doc in it. Always true where `historyOt` is false.
       */
      historyOtReady: boolean
      /** Whether the work other editors of this user's left unsent on closing has reached history: taken over and sent from once `historyOtReady`. */
      abandonedWorkSent: boolean
      /**
       * Apply the operations to the snapshot and submit them to history: the
       * only write path for a history-owned file tree. Throws if they do not
       * apply; a later divergence from history goes to the out-of-sync modal
       * instead.
       */
      applyHistoryOtChange: (operations: Operation[]) => void
      /**
       * The doc the project opens on. In order of preference: the file
       * history marks `main: true`; `fallback`, the pathname the backend
       * resolved from mongo; or one chosen by the rule project creation
       * applies, which is recorded so every client opens on it if this
       * session can write. Only that last case waits for doc content.
       *
       * Always `fallback` where the file tree is not history's.
       */
      resolveInitialRootDoc: (
        fallback: string | undefined
      ) => Promise<string | undefined>
      /**
       * Pathnames of folders that exist only in this session: history has no
       * folder entity, so an empty one cannot be written. See
       * `HistoryOtLocalFolders`.
       */
      localFolders: string[]
      createLocalFolder: (pathname: string) => void
      /**
       * Keep these folders whether or not the snapshot has a pathname under them.
       *
       * A folder is the prefix its contents' pathnames share, so the last of them
       * leaving is the folder itself going: there is nothing left to build it from. A
       * folder a file-tree action takes entities out of is kept here, because the user
       * asked for the entities to go rather than for the folder to.
       */
      keepLocalFolders: (pathnames: string[]) => void
      /**
       * Follow a rename, move or delete of a folder through the local
       * folders, whose empty members have no pathnames for the history change
       * to reach.
       */
      moveLocalFolders: (moves: LocalFolderMove[]) => void
      /**
       * The docs the editor opens when `historyOt` is set, in place of joining them
       * through real-time. Stable for the life of the provider; it waits for the
       * snapshot itself, so the editor can ask it for a doc straight away.
       */
      historyOtDocs: HistoryOtDocs
    }
  | undefined
>(undefined)

export const SnapshotProvider: FC<React.PropsWithChildren> = ({ children }) => {
  const { projectId, project, updateProject } = useProjectContext()
  const { role: detachRole } = useDetachContext()
  const editorSession = useEditorSession()
  const { socket, isConnected } = useConnectionContext()
  const { setOutOfSync, outOfSync, eventEmitter, permissionsLevel } =
    useIdeReactContext()
  const {
    showFileTreeOutOfSyncModal,
    showUnableToSyncModal,
    showGenericMessageModal,
    showProjectMovedOnModal,
  } = useModalsContext()
  const { t } = useTranslation()
  const user = useUserContext()
  const userId = user.id ?? null

  // The detached PDF window shows no tree from history, as below the stage it has none from mongo either: it never joins the project.
  const historyOt = detachRole !== 'detached' && fileTreeIsInHistory()

  const [snapshotLoadingState, setSnapshotLoadingState] =
    useState<SnapshotLoadingState>('')
  const [snapshotUpdater] = useState(
    () => new SnapshotUpdater(projectId, editorSession.blobs)
  )
  const [docContentRevision, setDocContentRevision] = useState(0)
  const [blobStore] = useState(
    () => new SimpleBlobStore(projectId, editorSession.blobs)
  )
  const [historyOtDocs] = useState(
    () =>
      new HistoryOtDocs(blobStore, () =>
        setDocContentRevision(revision => revision + 1)
      )
  )
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [historyOtReady, setHistoryOtReady] = useState(!historyOt)
  const [abandonedWorkSent, setAbandonedWorkSent] = useState(!historyOt)
  const [snapshotVersion, setSnapshotVersion] = useState(-1)
  const [snapshotRevision, setSnapshotRevision] = useState(0)
  const [fileTreeFromHistory, setFileTreeFromHistory] = useState(historyOt)
  const [localFolders, setLocalFolders] = useState<string[]>(() =>
    historyOt ? editorSession.readLocalFolders() : []
  )

  const attachedRef = useRef<AttachedClient | null>(null)
  const snapshotRef = useRef<Snapshot>()

  const markSnapshotMutated = useCallback(() => {
    setSnapshotRevision(revision => revision + 1)
  }, [])

  const [commentRevision, setCommentRevision] = useState(0)
  const markCommentsChanged = useCallback(() => {
    setCommentRevision(revision => revision + 1)
  }, [])

  /**
   * Pass on the docs a change moved, whether it came from here or from another client.
   *
   * Every doc it moved, not just the one that is open: a folder rename moves everything
   * beneath it, and whatever holds a doc by its pathname — its stored cursor and scroll
   * position, the editor state retained for it — has to hold it under the name it now
   * has, or the doc comes back to nothing.
   */
  const announceMoves = useCallback(
    (operations: Operation[]) => {
      const moves = operations
        .filter(
          (operation): operation is MoveFileOperation =>
            operation instanceof MoveFileOperation
        )
        .map(operation => ({
          pathname: operation.getPathname(),
          newPathname: operation.isRemoveFile()
            ? ''
            : operation.getNewPathname(),
        }))
      if (moves.length === 0) return
      followRenamedDocPositions(moves)
      eventEmitter.emit('docs:renamed', moves)
    },
    [eventEmitter]
  )

  // In an effect: the client counts the version only after `applyRemote`
  // returns, so mid-change it still reports the old one.
  useEffect(() => {
    const client = attachedRef.current?.client
    if (client) {
      setSnapshotVersion(client.getVersion())
    }
  }, [snapshotRevision])

  /**
   * The client has given up: the snapshot no longer matches history, or holds
   * work history will never accept. Lock the editor and ask for a reload.
   * Only the first error is reported, as the modal cannot be dismissed into a
   * working editor.
   */
  const reportedFatalErrorRef = useRef(false)
  const onFatalError = useCallback(
    (error: unknown) => {
      debugConsole.error('[historyOt] file tree is out of sync', error)
      if (reportedFatalErrorRef.current) return
      reportedFatalErrorRef.current = true
      setOutOfSync(true)
      showFileTreeOutOfSyncModal()
    },
    [setOutOfSync, showFileTreeOutOfSyncModal]
  )

  // The context reports read-only once the editor is locked, so keep the level
  // from before: it decides what a refusal tells the user.
  const permissionsLevelRef = useRef(permissionsLevel)
  useEffect(() => {
    if (!outOfSync) {
      permissionsLevelRef.current = permissionsLevel
    }
  }, [outOfSync, permissionsLevel])

  /**
   * The server will not take the change, and the client has stopped with the
   * work still on the device. Lock the editor, and let go of the stored record
   * only when the user discards it. Shown even after a fatal error, as only
   * this modal can let go of the record.
   */
  const onRefused = useCallback(() => {
    setOutOfSync(true)
    showUnableToSyncModal({
      reason: 'refused',
      permissionsLevel: permissionsLevelRef.current,
      // Settles only once storage no longer holds the work, or the reload would
      // offer it again.
      beforeClose: () => editorSession.write(null),
    })
  }, [setOutOfSync, showUnableToSyncModal, editorSession])

  const onProjectMovedOn = useCallback(() => {
    debugConsole.warn('[historyOt] history has moved past this session')
    showProjectMovedOnModal()
  }, [showProjectMovedOnModal])

  useEffect(() => {
    if (!fileTreeFromHistory) return

    let stop = false
    let handle: number

    // Changes published between the bootstrap fetch and the client being
    // built, delivered once it exists rather than refetched by the gap-fill.
    let buffered: AppliedMessage[] | null = []
    const bufferApplied = (message: AppliedMessage) => {
      buffered?.push(message)
    }

    const refresh = async () => {
      setSnapshotLoadingState('loading')
      try {
        const refreshed = await snapshotUpdater.refresh()
        setSnapshot(refreshed.snapshot)
        snapshotRef.current = refreshed.snapshot
        setSnapshotVersion(refreshed.snapshotVersion)
        setSnapshotLoadingState('')
        return refreshed
      } catch (err) {
        debugConsole.error(err)
        setSnapshotLoadingState('error')
        return null
      }
    }

    const poll = () => {
      refresh().finally(() => {
        if (stop) return
        // use a chain of timeouts to avoid concurrent updates
        handle = window.setTimeout(poll, 30_000)
      })
    }

    const attach = async (snapshot: Snapshot, version: number) => {
      // Read and fetched before the client exists, so nothing the client does can
      // interleave with the restore below.
      const { record, lastTimestamp } = editorSession.read()

      const fetched = record
        ? await fetchRawChangesSince(projectId, record.baseVersion)
        : []
      if (stop) return

      const attached = connectHistoryOtProjectClient({
        socket,
        projectId,
        editorSession,
        version,
        userId,
        lastTimestamp: lastTimestamp ? new Date(lastTimestamp) : undefined,
        applyRemote: (change: Change) => {
          const operations = change.getOperations()
          historyOtDocs.applyChange(operations, () => {
            // Strict: lenient mode swallows EditMissingFileError and
            // FileNotFoundError (kept for historical bad data), which on a
            // change history just accepted mean the snapshot has diverged.
            snapshot.applyAll([change], { strict: true })
          })
          announceMoves(operations)
          if (
            operations.some(
              operation => !(operation instanceof EditFileOperation)
            )
          ) {
            markSnapshotMutated()
            // An edit-only change cannot bring in a doc whose content is still
            // to be fetched.
            historyOtDocs.preloadDocsSoon()
          }
          if (changesComments(operations)) {
            markCommentsChanged()
          }
        },
        fetchSince: async (since: number) => {
          let changes: RawLoadedChange[]
          try {
            changes = await fetchRawChangesSince(projectId, since)
          } catch (error) {
            if (!(error instanceof VersionOutsideCurrentChunkError)) throw error
            // Asking again is refused the same way.
            attached.detach()
            onProjectMovedOn()
            return
          }
          // `attached`, not `attachedRef.current`: these changes were fetched
          // for this client's version, and an effect re-run may have replaced
          // it.
          changes.forEach((change, i) => {
            attached.client.onRemoteChange(since + i, change)
          })
        },
        onFatalError,
        onRefused,
        onSaveStateChange: hasUnsavedChanges =>
          historyOtDocs.onSaveStateChange(hasUnsavedChanges),
        onServerAnswer: () => historyOtDocs.onServerAnswer(),
      })
      attachedRef.current = attached

      if (record) {
        try {
          // The fetch above runs after the bootstrap, so it can reach past the
          // snapshot's version. `restoreFrom` takes only the changes the snapshot
          // already contains — it rebases onto them and refuses a set of the wrong
          // length rather than guessing — and the rest are changes the snapshot does
          // not have, which is exactly what the client's remote-change path is for.
          const alreadyApplied = version - record.baseVersion
          const restored = attached.client.restoreFrom(
            record,
            fetched.slice(0, alreadyApplied)
          )
          // The surviving operations are local work the fresh snapshot does not have,
          // so they go in before anything else touches it.
          applyOperations(snapshot, restored)
          markSnapshotMutated()
          if (changesComments(restored)) {
            markCommentsChanged()
          }

          // After the restore, so the operations it rebuilt exist to be transformed
          // against these. The client applies each one and counts the version itself.
          fetched.slice(alreadyApplied).forEach((change, i) => {
            attached.client.onRemoteChange(version + i, change)
          })
        } catch (error) {
          onFatalError(error)
        }
      }

      // Last, so a restored change exists to be transformed against these. The live
      // subscription is already in place, so anything arriving from here on is
      // delivered directly and the buffer is closed rather than emptied twice.
      const pending = buffered ?? []
      buffered = null
      socket.removeListener('historyOtUpdateApplied', bufferApplied)
      // Unguarded: the client reports a change it cannot apply through
      // `onFatalError` rather than throwing.
      for (const message of pending) {
        deliverApplied(attached.client, message)
      }

      // Last of all, so that a doc opening on the back of this only ever reads a
      // snapshot that already holds everything above.
      // Before anything reads a position: the ids these were stored under are the ones
      // the tree used to name a doc by.
      migrateStoredDocPositions(snapshot)

      historyOtDocs.attach({
        snapshot,
        project: {
          // Unlike `applyHistoryOtChange`, bumps only `commentRevision`, and
          // only for comment changes: a bump per keystroke would re-render
          // every reader of this context.
          submit: (operations: Operation[]) => {
            applyOperations(snapshot, operations)
            attached.client.submit(operations)
            if (changesComments(operations)) {
              markCommentsChanged()
            }
          },
          flush: () => attached.client.flush(),
          getVersion: () => attached.client.getVersion(),
          hasUnsavedChanges: () => attached.client.hasUnsavedChanges(),
          getOutstandingSince: () => attached.client.getOutstandingSince(),
          getPendingSince: () => attached.client.getPendingSince(),
        },
      })

      // After the attach, so that a doc opening on the back of this reads a snapshot
      // the docs are already attached to: what resolves an id an older session stored
      // is `historyOtDocs`, and before the attach it resolves nothing.
      setHistoryOtReady(true)

      // Not awaited: the editor loads the doc it opens itself, and this makes
      // the rest openable offline.
      historyOtDocs.preloadDocsSoon()

      takeAbandonedWork().catch(error => {
        // TODO(session-storage-errors): the editor stays read-only for the rest of the
        // page, as abandonedWorkSent is never set, and nothing says why.
        debugConsole.error('[historyOt] taking abandoned work failed', error)
      })
    }

    const abandonedWorkClients = new Set<{ detach: () => void }>()
    let stopTakingAbandonedWork = () => {}

    // Retried, as this tab may be offline by now too.
    const sendAbandonedWork = async (work: AbandonedWork) => {
      let retryDelay = BOOTSTRAP_RETRY_MIN
      while (!stop) {
        try {
          const done = Promise.withResolvers<void>()
          const connected = await connectAbandonedWorkClient({
            socket,
            projectId,
            blobs: editorSession.blobs,
            userId,
            work,
            onDone: done.resolve,
          })
          if (stop) {
            connected.detach()
            return
          }
          abandonedWorkClients.add(connected)
          await done.promise
          abandonedWorkClients.delete(connected)
          return
        } catch (error) {
          debugConsole.error('[historyOt] sending abandoned work failed', error)
          await new Promise(resolve => window.setTimeout(resolve, retryDelay))
          retryDelay = Math.min(retryDelay * 2, BOOTSTRAP_RETRY_MAX)
        }
      }
      work.release()
    }

    // Work editors closed with is sent before this tab edits; work an editor still open closes with later is sent while it edits.
    const takeAbandonedWork = async () => {
      const taken = await editorSession.takeAbandonedWork(work => {
        sendAbandonedWork(work)
      })
      stopTakingAbandonedWork = taken.stop
      if (stop) {
        taken.stop()
        for (const work of taken.now) work.release()
        return
      }
      await Promise.all(taken.now.map(sendAbandonedWork))
      if (stop) return
      setAbandonedWorkSent(true)
    }

    // One bootstrap fetch, then the socket: every change to the project's
    // history arrives on `historyOtUpdateApplied`, so there is nothing for a
    // poll to pick up.
    let retryDelay = BOOTSTRAP_RETRY_MIN
    const bootstrap = async () => {
      try {
        // Never rejects: it reports its own failure and answers null.
        const refreshed = await refresh()
        if (stop || !refreshed) return
        await attach(refreshed.snapshot, refreshed.snapshotVersion)
      } catch (error) {
        // Only reachable before a client exists (everything after reports
        // itself), so retried below rather than shown as a divergence.
        setSnapshotLoadingState('error')
        debugConsole.error('[historyOt] bootstrap failed', error)
      } finally {
        if (!stop && !attachedRef.current) {
          // Nothing else retries a failed bootstrap. Back off to a ceiling so
          // a persistent failure is not a hot loop.
          handle = window.setTimeout(bootstrap, retryDelay)
          retryDelay = Math.min(retryDelay * 2, BOOTSTRAP_RETRY_MAX)
        }
      }
    }

    if (historyOt) {
      socket.on('historyOtUpdateApplied', bufferApplied)
      bootstrap()
    } else {
      poll()
    }

    return () => {
      stop = true
      snapshotUpdater.abort()
      window.clearTimeout(handle)
      buffered = null
      socket.removeListener('historyOtUpdateApplied', bufferApplied)
      attachedRef.current?.detach()
      attachedRef.current = null
      stopTakingAbandonedWork()
      for (const client of abandonedWorkClients) client.detach()
      historyOtDocs.detach()
      setHistoryOtReady(!historyOt)
      setAbandonedWorkSent(!historyOt)
    }
  }, [
    projectId,
    editorSession,
    fileTreeFromHistory,
    snapshotUpdater,
    historyOt,
    historyOtDocs,
    socket,
    userId,
    announceMoves,
    markSnapshotMutated,
    markCommentsChanged,
    onFatalError,
    onRefused,
    onProjectMovedOn,
  ])

  // Only on a reconnection: at first connect, the client's version came from
  // a snapshot fetched on this connection.
  const wasConnectedRef = useRef(isConnected)
  useEffect(() => {
    if (!isConnected) {
      wasConnectedRef.current = false
      return
    }
    if (wasConnectedRef.current) return
    wasConnectedRef.current = true
    attachedRef.current?.client.onReconnect().catch(error => {
      debugConsole.error('[historyOt] reconnect failed', error)
    })
  }, [isConnected])

  // Follow the root doc as history records it. The project's own `rootDocPath` seeds it
  // from mongo, which is still the record for a project whose file has not been marked
  // yet; once one has, the snapshot is what says so — including after this editor or
  // another has just changed it.
  //
  // Written back onto the project rather than exposed separately because an entity in a
  // tree built from history is named by its pathname: the main file's pathname is the
  // root doc's id, in the form everything that reads `rootDocId` already expects.
  useEffect(() => {
    if (!historyOt || !snapshot || !project) return
    const pathname = snapshot.getPathnameWithDocFlag('main')
    if (!pathname || pathname === project.rootDocId) return
    updateProject({ rootDocId: pathname })
  }, [historyOt, snapshot, snapshotRevision, project, updateProject])

  // The main bibliography, followed the same way and for the same reasons as the root
  // doc above.
  useEffect(() => {
    if (!historyOt || !snapshot || !project) return
    const pathname = snapshot.getPathnameWithDocFlag('mainBibliography')
    if (!pathname || pathname === project.mainBibliographyDocId) return
    updateProject({ mainBibliographyDocId: pathname })
  }, [historyOt, snapshot, snapshotRevision, project, updateProject])

  // On every change, not on unload: an empty folder exists nowhere else, so a
  // reload right after creating one must keep it. Only the empty ones: history has
  // the rest, and the logout asks before discarding what is kept.
  useEffect(() => {
    if (!historyOt || !snapshot) return
    editorSession.writeLocalFolders(
      emptyLocalFolders(localFolders, snapshot.getFilePathnames())
    )
  }, [historyOt, editorSession, localFolders, snapshot, snapshotRevision])

  // Folders an editor that has gone left, taken over with its work.
  useEffect(() => {
    if (!historyOt) return
    return editorSession.watchLocalFolders(adopted =>
      setLocalFolders(pathnames => keptLocalFolders(pathnames, adopted))
    )
  }, [historyOt, editorSession])

  // Tell the user on the first lost connection if storage is not exempt from
  // eviction: that is when the stored work becomes the only copy. Asked again, as
  // the browser may not have granted it on load.
  const hadConnection = useRef(false)
  const askedToPersist = useRef(false)
  useEffect(() => {
    if (isConnected) {
      hadConnection.current = true
      return
    }
    if (
      !historyOt ||
      !editorSession.durable ||
      !hadConnection.current ||
      askedToPersist.current
    ) {
      return
    }
    askedToPersist.current = true
    ensurePersistence()
      .then(persisted => {
        if (persisted) return
        showGenericMessageModal(
          t('offline_work_may_not_be_kept'),
          t('offline_work_may_not_be_kept_message')
        )
      })
      .catch(err => {
        debugConsole.error(err)
      })
  }, [historyOt, editorSession, isConnected, showGenericMessageModal, t])

  const createLocalFolder = useCallback((pathname: string) => {
    setLocalFolders(pathnames => addedLocalFolder(pathnames, pathname))
  }, [])

  const keepLocalFolders = useCallback((kept: string[]) => {
    setLocalFolders(pathnames => keptLocalFolders(pathnames, kept))
  }, [])

  const moveLocalFolders = useCallback((moves: LocalFolderMove[]) => {
    setLocalFolders(pathnames =>
      moves.reduce(
        (current, move) => movedLocalFolders(current, move),
        pathnames
      )
    )
  }, [])

  const applyHistoryOtChange = useCallback(
    (operations: Operation[]) => {
      const client = attachedRef.current?.client
      const snapshot = snapshotRef.current
      if (!client || !snapshot) {
        // Unreachable from the file tree, which stays read-only until the
        // snapshot has loaded.
        throw new Error('history-ot snapshot is unavailable')
      }
      // Applied before sending: the file tree is rebuilt from the snapshot, and
      // the client transforms remote changes past operations the snapshot
      // already holds.
      historyOtDocs.applyChange(operations, () =>
        applyOperations(snapshot, operations)
      )
      announceMoves(operations)
      markSnapshotMutated()
      // As for a remote change: a file-tree change can bring in a doc whose
      // content is only a blob so far, which offline is openable only once loaded.
      if (
        operations.some(operation => !(operation instanceof EditFileOperation))
      ) {
        historyOtDocs.preloadDocsSoon()
      }
      client.submit(operations)
      // A file-tree action is one whole change, so it is sent now rather than
      // held for the debounce window.
      client.flush()
    },
    [announceMoves, historyOtDocs, markSnapshotMutated]
  )

  const resolveInitialRootDoc = useCallback(
    async (fallback: string | undefined) => {
      const snapshot = snapshotRef.current
      if (!historyOt || !snapshot) return fallback
      const recorded = snapshot.getPathnameWithDocFlag('main')
      if (recorded !== undefined) return recorded
      if (fallback) return fallback

      // Choosing reads each doc's content, which the snapshot holds only as
      // hashes until loaded.
      await historyOtDocs.preloadDocs()
      const candidates = []
      for (const pathname of snapshot.getFilePathnames()) {
        const file = snapshot.getFile(pathname)
        // A file with metadata of its own cannot also carry the root-doc flag,
        // as history's metadata shapes do not combine.
        if (!file || !isDocumentMetadata(file.getMetadata())) continue
        const content = file.getContent()
        if (content == null) continue
        const candidate = rootDocCandidate(pathname, content)
        if (candidate) candidates.push(candidate)
      }
      const chosen = chooseRootDoc(snapshot, candidates)
      if (!chosen) return undefined
      // Marking the root doc is a file-tree change, which real-time accepts
      // only from a client with write access.
      const canWrite =
        permissionsLevel === 'owner' || permissionsLevel === 'readAndWrite'
      if (canWrite && chosen.operations.length > 0) {
        applyHistoryOtChange(chosen.operations)
      }
      return chosen.pathname
    },
    [applyHistoryOtChange, historyOt, historyOtDocs, permissionsLevel]
  )

  const liveFiles = useMemo(
    () =>
      historyOt && snapshot ? new ProjectFiles(snapshot, blobStore) : undefined,
    [blobStore, historyOt, snapshot]
  )

  const value = useMemo(
    () => ({
      snapshot,
      liveFiles,
      snapshotVersion,
      snapshotRevision,
      docContentRevision,
      commentRevision,
      snapshotLoadingState,
      fileTreeFromHistory,
      setFileTreeFromHistory,
      historyOt,
      historyOtReady,
      abandonedWorkSent,
      applyHistoryOtChange,
      resolveInitialRootDoc,
      localFolders,
      createLocalFolder,
      keepLocalFolders,
      moveLocalFolders,
      historyOtDocs,
    }),
    [
      snapshot,
      liveFiles,
      snapshotVersion,
      snapshotRevision,
      docContentRevision,
      commentRevision,
      snapshotLoadingState,
      fileTreeFromHistory,
      setFileTreeFromHistory,
      historyOt,
      historyOtReady,
      abandonedWorkSent,
      applyHistoryOtChange,
      resolveInitialRootDoc,
      localFolders,
      createLocalFolder,
      keepLocalFolders,
      moveLocalFolders,
      historyOtDocs,
    ]
  )

  return (
    <SnapshotContext.Provider value={value}>
      {children}
    </SnapshotContext.Provider>
  )
}

export function useSnapshotContext() {
  const context = useContext(SnapshotContext)
  if (!context) {
    throw new Error(
      'useSnapshotContext is only available within SnapshotProvider'
    )
  }
  return context
}
