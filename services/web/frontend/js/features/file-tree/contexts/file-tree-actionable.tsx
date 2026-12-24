import {
  createContext,
  useCallback,
  useMemo,
  useReducer,
  useContext,
  useEffect,
  useState,
  FC,
} from 'react'

import OError from '@overleaf/o-error'
import { Operation, Snapshot } from '@overleaf/editor-core'

import { mapSeries } from '../../../infrastructure/promise'

import {
  syncRename,
  syncDelete,
  syncMove,
  syncCreateEntity,
  syncCreateLinkedFileByPath,
  NewDocEntity,
  NewLinkedFileEntity,
  NewEntity,
  syncRootDocId,
} from '../util/sync-mutation'
import {
  createDocOperations,
  deleteOperations,
  folderPathOf,
  moveOperations,
  pathnameInFolder,
  renameOperations,
  setMainDocOperations,
} from '../util/history-ot-operations'
import { LocalFolderMove } from '../util/local-folders'
import { findInTree, findInTreeOrThrow } from '../util/find-in-tree'
import { FileTreeFindResult } from '@/features/ide-react/types/file-tree'
import { isNameUniqueInFolder } from '../util/is-name-unique-in-folder'
import { isBlockedFilename, isCleanFilename } from '../util/safe-path'

import { useProjectContext } from '../../../shared/context/project-context'
import { useFileTreeData } from '../../../shared/context/file-tree-data-context'
import { useFileTreeSelectable } from './file-tree-selectable'

import {
  InvalidFilenameError,
  BlockedFilenameError,
  DuplicateFilenameError,
  DuplicateFilenameMoveError,
} from '../errors'
import { Folder } from '../../../../../types/folder'
import { useReferencesContext } from '@/features/ide-react/context/references-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { FileTreeEntity } from '@ol-types/file-tree-entity'
import { Doc } from '@ol-types/doc'
import { isValidTeXFile } from '@/main/is-valid-tex-file'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import {
  downloadFileBytes,
  downloadFileContent,
  downloadFileFromUrl,
} from '@/utils/download-file'
import { debugConsole } from '@/utils/debugging'
import useIsBlobStored from '@/features/ide-react/hooks/use-is-blob-stored'

type DroppedFile = File & {
  relativePath?: string
}

type DroppedFiles = {
  files: DroppedFile[]
  targetFolderId: string
}

const FileTreeActionableContext = createContext<
  | {
      isDeleting: boolean
      isRenaming: boolean
      isCreatingFile: boolean
      isCreatingFolder: boolean
      isMoving: boolean
      inFlight: boolean
      actionedEntities: FileTreeEntity[] | null
      newFileCreateMode: any | null
      error: any | null
      canDelete: boolean
      canBulkDelete: boolean
      canRename: boolean
      canCreate: boolean
      parentFolderId: string
      selectedEntity: FileTreeFindResult | null
      isDuplicate: (parentFolderId: string, name: string) => boolean
      startRenaming: any
      finishRenaming: any
      startDeleting: any
      finishDeleting: any
      finishMoving: any
      startCreatingFile: any
      startCreatingFolder: any
      finishCreatingFolder: any
      startCreatingDocOrFile: any
      startUploadingDocOrFile: any
      finishCreatingDoc: (
        entity: Omit<NewDocEntity, 'endpoint'>
      ) => Promise<Doc | undefined>
      finishCreatingLinkedFile: (
        entity: Omit<NewLinkedFileEntity, 'endpoint'>
      ) => Promise<{ new_file_id: string } | undefined>
      cancel: () => void
      droppedFiles: { files: File[]; targetFolderId: string } | null
      setDroppedFiles: (value: DroppedFiles | null) => void
      /** Where the server serves the selected entity from, when it serves it at all. */
      downloadPath?: string
      downloadFromSnapshot?: () => void
      downloadFromSnapshotNeedsNetwork: boolean
      canSetRootDocId: boolean
      setRootDocId: () => Promise<void>
    }
  | undefined
>(undefined)

/* eslint-disable no-unused-vars */
enum ACTION_TYPES {
  START_RENAME = 'START_RENAME',
  START_DELETE = 'START_DELETE',
  DELETING = 'DELETING',
  START_CREATE_FILE = 'START_CREATE_FILE',
  START_CREATE_FOLDER = 'START_CREATE_FOLDER',
  CREATING_FILE = 'CREATING_FILE',
  CREATING_FOLDER = 'CREATING_FOLDER',
  MOVING = 'MOVING',
  CANCEL = 'CANCEL',
  CLEAR = 'CLEAR',
  ERROR = 'ERROR',
}
/* eslint-enable no-unused-vars */

type State = {
  isDeleting: boolean
  isRenaming: boolean
  isCreatingFile: boolean
  isCreatingFolder: boolean
  isMoving: boolean
  inFlight: boolean
  actionedEntities: FileTreeEntity[] | null
  newFileCreateMode: any | null
  error: unknown | null
}

const defaultState: State = {
  isDeleting: false,
  isRenaming: false,
  isCreatingFile: false,
  isCreatingFolder: false,
  isMoving: false,
  inFlight: false,
  actionedEntities: null,
  newFileCreateMode: null,
  error: null,
}

function fileTreeActionableReadOnlyReducer(state: State) {
  return state
}

type Action =
  | {
      type: ACTION_TYPES.START_RENAME
    }
  | {
      type: ACTION_TYPES.START_DELETE
      actionedEntities: FileTreeEntity[] | null
    }
  | {
      type: ACTION_TYPES.START_CREATE_FILE
      newFileCreateMode: any | null
    }
  | {
      type: ACTION_TYPES.START_CREATE_FOLDER
    }
  | {
      type: ACTION_TYPES.CREATING_FILE
    }
  | {
      type: ACTION_TYPES.CREATING_FOLDER
    }
  | {
      type: ACTION_TYPES.DELETING
    }
  | {
      type: ACTION_TYPES.MOVING
    }
  | {
      type: ACTION_TYPES.CLEAR
    }
  | {
      type: ACTION_TYPES.CANCEL
    }
  | {
      type: ACTION_TYPES.ERROR
      error: unknown
    }

function fileTreeActionableReducer(state: State, action: Action) {
  switch (action.type) {
    case ACTION_TYPES.START_RENAME:
      return { ...defaultState, isRenaming: true }
    case ACTION_TYPES.START_DELETE:
      return {
        ...defaultState,
        isDeleting: true,
        actionedEntities: action.actionedEntities,
      }
    case ACTION_TYPES.START_CREATE_FILE:
      return {
        ...defaultState,
        isCreatingFile: true,
        newFileCreateMode: action.newFileCreateMode,
      }
    case ACTION_TYPES.START_CREATE_FOLDER:
      return { ...defaultState, isCreatingFolder: true }
    case ACTION_TYPES.CREATING_FILE:
      return {
        ...defaultState,
        isCreatingFile: true,
        newFileCreateMode: state.newFileCreateMode,
        inFlight: true,
      }
    case ACTION_TYPES.CREATING_FOLDER:
      return { ...defaultState, isCreatingFolder: true, inFlight: true }
    case ACTION_TYPES.DELETING:
      // keep `actionedEntities` so the entities list remains displayed in the
      // delete modal
      return {
        ...defaultState,
        isDeleting: true,
        inFlight: true,
        actionedEntities: state.actionedEntities,
      }
    case ACTION_TYPES.MOVING:
      return {
        ...defaultState,
        isMoving: true,
        inFlight: true,
      }
    case ACTION_TYPES.CLEAR:
      return { ...defaultState }
    case ACTION_TYPES.CANCEL:
      if (state.inFlight) return state
      return { ...defaultState }
    case ACTION_TYPES.ERROR:
      return { ...state, inFlight: false, error: action.error }
    default:
      throw new Error(`Unknown user action type: ${(action as Action).type}`)
  }
}

export const FileTreeActionableProvider: FC<React.PropsWithChildren> = ({
  children,
}) => {
  const { projectId, project, updateProject } = useProjectContext()
  const { fileTreeReadOnly } = useFileTreeData()
  const { indexAllReferences } = useReferencesContext()
  const { write } = usePermissionsContext()
  const {
    snapshot,
    snapshotVersion,
    historyOt,
    applyHistoryOtChange,
    createLocalFolder,
    keepLocalFolders,
    moveLocalFolders,
    historyOtDocs,
    liveFiles,
  } = useSnapshotContext()

  const rootDocId = project?.rootDocId

  const [state, dispatch] = useReducer(
    fileTreeReadOnly
      ? fileTreeActionableReadOnlyReducer
      : fileTreeActionableReducer,
    defaultState
  )

  const { fileTreeData, dispatchRename, dispatchMove } = useFileTreeData()
  const { selectedEntityIds, isRootFolderSelected } = useFileTreeSelectable()

  // return the selected entity if there is only one selected
  const selectedEntity = useMemo(() => {
    if (selectedEntityIds.size === 1) {
      const [selectedEntityId] = selectedEntityIds
      return findInTree(fileTreeData, selectedEntityId)
    }
    return null
  }, [fileTreeData, selectedEntityIds])

  const [droppedFiles, setDroppedFiles] = useState<DroppedFiles | null>(null)

  /**
   * Change the project's files in history, the only write path for a file tree the
   * history system owns: mongo has no `rootFolder` for the REST endpoints to mutate,
   * so they are not a fallback.
   *
   * One change per user action rather than one per entity, because history rebases a
   * change atomically.
   *
   * A failure is reported as an action error rather than being swallowed: the change
   * has not been made, and the file tree still shows what it showed before, so the
   * user needs to know it did not take. Waiting for a snapshot that has not loaded
   * happens inside `applyHistoryOtChange`, which builds the operations afterwards so
   * that they are built against the snapshot they are applied to.
   *
   * `movedFolders` and `keptFolders` are the same action as it applies to the folders that
   * exist only in this session, which the operations cannot reach: a folder is a pathname
   * prefix to history, so one with nothing under it has no pathname for an operation to
   * name. They are part of the same call because they are one action — an action on a
   * folder that holds files is both. `movedFolders` is where the action leaves the folders
   * it acts on, and `keptFolders` the folders it takes entities out of, which have to
   * survive the last pathname under them going.
   */
  const applyToHistory = useCallback(
    (
      buildOperations: (snapshot: Snapshot) => Operation[],
      {
        keptFolders = [],
        movedFolders = [],
      }: {
        keptFolders?: string[]
        movedFolders?: LocalFolderMove[]
      } = {}
    ) => {
      try {
        if (!snapshot) {
          throw new OError('snapshot is not loaded')
        }
        applyHistoryOtChange(buildOperations(snapshot))
        // After the change rather than before, so that a failure above leaves the tree
        // as it was instead of moving a folder whose contents stayed put.
        if (keptFolders.length > 0) {
          keepLocalFolders(keptFolders)
        }
        if (movedFolders.length > 0) {
          moveLocalFolders(movedFolders)
        }
        return true
      } catch (error) {
        dispatch({ type: ACTION_TYPES.ERROR, error })
        return false
      }
    },
    [applyHistoryOtChange, keepLocalFolders, moveLocalFolders, snapshot]
  )

  const startRenaming = useCallback(() => {
    dispatch({ type: ACTION_TYPES.START_RENAME })
  }, [])

  // update the entity with the new name immediately in the tree, but revert to
  // the old name if the sync fails
  const finishRenaming = useCallback(
    (newName: string) => {
      if (!selectedEntity) {
        throw new OError('no single selected entity to rename')
      }
      const selectedEntityId = selectedEntity.entity._id
      const oldName = selectedEntity.entity.name
      if (newName === oldName) {
        return dispatch({ type: ACTION_TYPES.CLEAR })
      }

      const error = validateRename(fileTreeData, selectedEntity, newName)
      if (error) return dispatch({ type: ACTION_TYPES.ERROR, error })

      dispatch({ type: ACTION_TYPES.CLEAR })

      if (historyOt) {
        return applyToHistory(
          snapshot =>
            renameOperations(fileTreeData, snapshot, selectedEntityId, newName),
          {
            movedFolders:
              selectedEntity.type === 'folder'
                ? [
                    {
                      from: folderPathnameOf(fileTreeData, selectedEntity),
                      to: pathnameInFolder(
                        fileTreeData,
                        selectedEntity.parentFolderId,
                        newName
                      ),
                    },
                  ]
                : [],
          }
        )
      }

      dispatchRename(selectedEntityId, newName)
      return syncRename(
        projectId,
        selectedEntity.type,
        selectedEntityId,
        newName
      ).catch(error => {
        dispatchRename(selectedEntityId, oldName)
        // The state from this error action isn't used anywhere right now
        // but we need to handle the error for linting
        dispatch({ type: ACTION_TYPES.ERROR, error })
      })
    },
    [
      applyToHistory,
      dispatchRename,
      fileTreeData,
      historyOt,
      projectId,
      selectedEntity,
    ]
  )

  const isDuplicate = useCallback(
    (parentFolderId: string, name: string) => {
      return !isNameUniqueInFolder(fileTreeData, parentFolderId, name)
    },
    [fileTreeData]
  )

  // init deletion flow (this will open the delete modal).
  // A copy of the selected entities is set as `actionedEntities` so it is kept
  // unchanged as the entities are deleted and the selection is updated
  const startDeleting = useCallback(() => {
    const actionedEntities = Array.from(selectedEntityIds).map(
      entityId => findInTreeOrThrow(fileTreeData, entityId).entity
    )
    dispatch({ type: ACTION_TYPES.START_DELETE, actionedEntities })
  }, [fileTreeData, selectedEntityIds])

  // deletes entities in series. Tree will be updated via the socket event
  const finishDeleting = useCallback(() => {
    dispatch({ type: ACTION_TYPES.DELETING })

    if (historyOt) {
      const entityIds = Array.from(selectedEntityIds)
      const founds = entityIds.map(id => findInTreeOrThrow(fileTreeData, id))
      const shouldReindex = founds.some(found =>
        /\.bib$/.test(found.entity.name)
      )
      // A folder is deleted here even when it held nothing for the operations to
      // remove; without this it would come straight back on the next rebuild.
      const movedFolders = founds
        .filter(found => found.type === 'folder')
        .map(found => ({
          from: folderPathnameOf(fileTreeData, found),
          to: null,
        }))
      const applied = applyToHistory(
        snapshot => deleteOperations(fileTreeData, snapshot, entityIds),
        { keptFolders: vacatedFoldersOf(fileTreeData, founds), movedFolders }
      )
      // Only on success: CLEAR resets the error, so dispatching it unconditionally
      // wipes the one applyToHistory has just dispatched and the modal never shows.
      if (!applied) return undefined
      if (shouldReindex) {
        indexAllReferences(true)
      }
      return dispatch({ type: ACTION_TYPES.CLEAR })
    }

    let shouldReindexReferences = false

    return (
      mapSeries(Array.from(selectedEntityIds), id => {
        const found = findInTreeOrThrow(fileTreeData, id)
        shouldReindexReferences =
          shouldReindexReferences || /\.bib$/.test(found.entity.name)
        return syncDelete(projectId, found.type, found.entity._id).catch(
          error => {
            // throw unless 404
            if (error.info.statusCode !== 404) {
              throw error
            }
          }
        )
      })
        // @ts-ignore (TODO: improve mapSeries types)
        .then(() => {
          if (shouldReindexReferences) {
            indexAllReferences(true)
          }
          dispatch({ type: ACTION_TYPES.CLEAR })
        })
        .catch((error: Error) => {
          // set an error and allow user to retry
          dispatch({ type: ACTION_TYPES.ERROR, error })
        })
    )
  }, [
    applyToHistory,
    fileTreeData,
    historyOt,
    projectId,
    selectedEntityIds,
    indexAllReferences,
  ])

  // moves entities. Tree is updated immediately and data are sync'd after.
  const finishMoving = useCallback(
    (toFolderId: string, draggedEntityIds: Set<string>) => {
      dispatch({ type: ACTION_TYPES.MOVING })

      // find entities and filter out no-ops and nested files
      const founds = Array.from(draggedEntityIds)
        .map(draggedEntityId =>
          findInTreeOrThrow(fileTreeData, draggedEntityId)
        )
        .filter(
          found =>
            found.parentFolderId !== toFolderId &&
            !draggedEntityIds.has(found.parentFolderId)
        )

      // make sure all entities can be moved, return early otherwise
      const isMoveToRoot = toFolderId === fileTreeData._id
      const validationError = founds
        .map(found =>
          validateMove(fileTreeData, toFolderId, found, isMoveToRoot)
        )
        .find(error => error)
      if (validationError) {
        return dispatch({ type: ACTION_TYPES.ERROR, error: validationError })
      }

      if (historyOt) {
        const entityIds = founds.map(found => found.entity._id)
        const movedFolders = founds
          .filter(found => found.type === 'folder')
          .map(found => ({
            from: folderPathnameOf(fileTreeData, found),
            to: pathnameInFolder(fileTreeData, toFolderId, found.entity.name),
          }))
        const applied = applyToHistory(
          snapshot =>
            moveOperations(fileTreeData, snapshot, entityIds, toFolderId),
          { keptFolders: vacatedFoldersOf(fileTreeData, founds), movedFolders }
        )
        if (!applied) return undefined
        return dispatch({ type: ACTION_TYPES.CLEAR })
      }

      // keep track of old parent folder ids so we can revert entities if sync fails
      const oldParentFolderIds: Record<string, string> = {}
      let isMoveFailed = false

      // dispatch moves immediately
      founds.forEach(found => {
        oldParentFolderIds[found.entity._id] = found.parentFolderId
        dispatchMove(found.entity._id, toFolderId)
      })

      // sync dispatched moves after
      return (
        mapSeries(founds, async found => {
          try {
            await syncMove(projectId, found.type, found.entity._id, toFolderId)
          } catch (error) {
            isMoveFailed = true
            dispatchMove(found.entity._id, oldParentFolderIds[found.entity._id])
            dispatch({ type: ACTION_TYPES.ERROR, error })
          }
        })
          // @ts-ignore (TODO: improve mapSeries types)
          .then(() => {
            if (!isMoveFailed) {
              dispatch({ type: ACTION_TYPES.CLEAR })
            }
          })
      )
    },
    [applyToHistory, dispatchMove, fileTreeData, historyOt, projectId]
  )

  const startCreatingFolder = useCallback(() => {
    dispatch({ type: ACTION_TYPES.START_CREATE_FOLDER })
  }, [])

  const parentFolderId = useMemo(() => {
    return getSelectedParentFolderId(
      fileTreeData,
      selectedEntityIds,
      isRootFolderSelected
    )
  }, [fileTreeData, selectedEntityIds, isRootFolderSelected])

  const finishCreatingEntity = useCallback(
    (entity: NewEntity) => {
      const error = validateCreate(fileTreeData, parentFolderId, entity)
      if (error) {
        return Promise.reject(error)
      }

      return syncCreateEntity(projectId, parentFolderId, entity)
    },
    [fileTreeData, parentFolderId, projectId]
  )

  /**
   * Add a folder to a file tree that history owns.
   *
   * Nothing is written and nothing is sent: history has no folder entity, only the
   * pathname prefix a folder's contents share, so an empty folder exists in this session
   * alone until something is put in it. See `HistoryOtLocalFolders`.
   */
  const finishCreatingFolderInHistory = useCallback(
    (name: string) => {
      dispatch({ type: ACTION_TYPES.CREATING_FOLDER })

      const error = validateCreate(fileTreeData, parentFolderId, {
        name,
        endpoint: 'folder',
      })
      if (error) {
        return dispatch({ type: ACTION_TYPES.ERROR, error })
      }

      createLocalFolder(pathnameInFolder(fileTreeData, parentFolderId, name))
      return dispatch({ type: ACTION_TYPES.CLEAR })
    },
    [createLocalFolder, fileTreeData, parentFolderId]
  )

  const finishCreatingFolder = useCallback(
    (name: string) => {
      if (historyOt) {
        return finishCreatingFolderInHistory(name)
      }
      dispatch({ type: ACTION_TYPES.CREATING_FOLDER })
      return finishCreatingEntity({ endpoint: 'folder', name })
        .then(() => {
          dispatch({ type: ACTION_TYPES.CLEAR })
        })
        .catch(error => {
          dispatch({ type: ACTION_TYPES.ERROR, error })
        })
    },
    [finishCreatingEntity, finishCreatingFolderInHistory, historyOt]
  )

  const startCreatingFile = useCallback((newFileCreateMode: any) => {
    dispatch({ type: ACTION_TYPES.START_CREATE_FILE, newFileCreateMode })
  }, [])

  const startCreatingDocOrFile = useCallback(() => {
    startCreatingFile('doc')
  }, [startCreatingFile])

  const startUploadingDocOrFile = useCallback(() => {
    startCreatingFile('upload')
  }, [startCreatingFile])

  type FinishCreatingDocOrFileReturn<T> = T extends NewDocEntity
    ? Promise<Doc | undefined>
    : T extends NewLinkedFileEntity
      ? Promise<{ new_file_id: string } | undefined>
      : never

  const finishCreatingDocOrFile = useCallback(
    <T extends NewDocEntity | NewLinkedFileEntity>(
      entity: T
    ): FinishCreatingDocOrFileReturn<T> => {
      dispatch({ type: ACTION_TYPES.CREATING_FILE })

      return finishCreatingEntity(entity)
        .then(docOrFile => {
          dispatch({ type: ACTION_TYPES.CLEAR })
          return docOrFile
        })
        .catch(error => {
          dispatch({ type: ACTION_TYPES.ERROR, error })
        }) as FinishCreatingDocOrFileReturn<T>
    },
    [finishCreatingEntity]
  )

  /**
   * Add an empty doc to a file tree that history owns.
   *
   * The new doc's _id is its pathname, as in the tree from history. The snapshot
   * already holds it, so it can be opened before the rebuilt tree shows it.
   */
  const finishCreatingDocInHistory = useCallback(
    async (
      entity: Omit<NewDocEntity, 'endpoint'>
    ): Promise<Doc | undefined> => {
      dispatch({ type: ACTION_TYPES.CREATING_FILE })

      const error = validateCreate(fileTreeData, parentFolderId, {
        ...entity,
        endpoint: 'doc',
      })
      if (error) {
        dispatch({ type: ACTION_TYPES.ERROR, error })
        return undefined
      }

      const pathname = pathnameInFolder(
        fileTreeData,
        parentFolderId,
        entity.name
      )
      const applied = applyToHistory(() =>
        createDocOperations(fileTreeData, parentFolderId, entity.name)
      )
      if (!applied) return undefined
      dispatch({ type: ACTION_TYPES.CLEAR })
      return { _id: pathname, name: entity.name }
    },
    [applyToHistory, fileTreeData, parentFolderId]
  )

  const finishCreatingDoc = useCallback(
    (entity: Omit<NewDocEntity, 'endpoint'>) => {
      if (historyOt) {
        return finishCreatingDocInHistory(entity)
      }
      return finishCreatingDocOrFile({ ...entity, endpoint: 'doc' })
    },
    [finishCreatingDocInHistory, finishCreatingDocOrFile, historyOt]
  )

  /**
   * Import a linked file into a file tree that history owns. Resolves with
   * nothing: the file appears only once the server's change arrives over the
   * socket.
   */
  const finishCreatingLinkedFileInHistory = useCallback(
    async (entity: Omit<NewLinkedFileEntity, 'endpoint'>) => {
      dispatch({ type: ACTION_TYPES.CREATING_FILE })

      const validationError = validateCreate(fileTreeData, parentFolderId, {
        ...entity,
        endpoint: 'linked_file',
      })
      if (validationError) {
        dispatch({ type: ACTION_TYPES.ERROR, error: validationError })
        return undefined
      }

      try {
        await syncCreateLinkedFileByPath(
          projectId,
          pathnameInFolder(fileTreeData, parentFolderId, entity.name),
          snapshotVersion,
          entity.provider,
          entity.data
        )
      } catch (error) {
        dispatch({ type: ACTION_TYPES.ERROR, error })
        return undefined
      }

      dispatch({ type: ACTION_TYPES.CLEAR })
      return undefined
    },
    [fileTreeData, parentFolderId, projectId, snapshotVersion]
  )

  const finishCreatingLinkedFile = useCallback(
    (entity: Omit<NewLinkedFileEntity, 'endpoint'>) => {
      if (historyOt) {
        return finishCreatingLinkedFileInHistory(entity)
      }
      return finishCreatingDocOrFile({ ...entity, endpoint: 'linked_file' })
    },
    [finishCreatingDocOrFile, finishCreatingLinkedFileInHistory, historyOt]
  )

  const cancel = useCallback(() => {
    dispatch({ type: ACTION_TYPES.CANCEL })
  }, [])

  // listen for `file-tree.start-creating` events
  useEffect(() => {
    function handleEvent(event: Event) {
      startCreatingFile((event as CustomEvent<{ mode: string }>).detail.mode)
    }

    window.addEventListener('file-tree.start-creating', handleEvent)

    return () => {
      window.removeEventListener('file-tree.start-creating', handleEvent)
    }
  }, [startCreatingFile])

  // build the path for downloading a single file or doc
  const downloadPath = useMemo(() => {
    if (historyOt || !selectedEntity) return undefined

    if (selectedEntity.type === 'fileRef') {
      return `/project/${projectId}/blob/${selectedEntity.entity.hash}`
    }

    if (selectedEntity.type === 'doc') {
      return `/project/${projectId}/doc/${selectedEntity.entity._id}/download`
    }
  }, [historyOt, projectId, selectedEntity])

  const downloadFromSnapshot = useMemo(() => {
    if (!historyOt || !selectedEntity) return undefined

    if (selectedEntity.type === 'doc') {
      return () => {
        historyOtDocs
          .readDoc(selectedEntity.entity._id)
          .then(content =>
            downloadFileContent(content, selectedEntity.entity.name)
          )
          .catch(error => {
            dispatch({ type: ACTION_TYPES.ERROR, error })
          })
      }
    }

    if (selectedEntity.type === 'fileRef' && liveFiles) {
      const { _id, name, hash } = selectedEntity.entity
      const fromServer = () =>
        downloadFileFromUrl(`/project/${projectId}/blob/${hash}`, name)
      return () => {
        liveFiles
          .getFileBytes(_id)
          .then(bytes => {
            if (bytes) {
              downloadFileBytes(bytes, name)
            } else {
              fromServer()
            }
          })
          .catch(error => {
            debugConsole.error(error)
            fromServer()
          })
      }
    }

    return undefined
  }, [historyOt, historyOtDocs, liveFiles, projectId, selectedEntity])

  const selectedFileHash =
    historyOt && selectedEntity?.type === 'fileRef'
      ? selectedEntity.entity.hash
      : undefined
  const selectedFileIsStored = useIsBlobStored(selectedFileHash)
  const downloadFromSnapshotNeedsNetwork = Boolean(
    selectedFileHash && !selectedFileIsStored
  )

  const canSetRootDocId = useMemo(() => {
    // must have write permission on the project
    if (!write) {
      return false
    }

    // must be only one doc selected
    if (selectedEntity?.type !== 'doc') {
      return false
    }

    // must not already be the root doc
    if (rootDocId && selectedEntity.entity._id === rootDocId) {
      return false
    }

    // must have a valid root doc extension
    return isValidTeXFile(selectedEntity.entity.name)
  }, [rootDocId, selectedEntity, write])

  const setRootDocId = useCallback(async () => {
    if (!selectedEntity) return
    const selectedEntityId = selectedEntity.entity._id

    if (historyOt) {
      // History records the root doc as `main: true` on the file, so this is a change to
      // the project like any other -- and the snapshot is where the editor reads it back
      // from, so there is nothing to write onto the project here.
      applyToHistory((snapshot: Snapshot) =>
        setMainDocOperations(fileTreeData, snapshot, selectedEntityId)
      )
      return
    }

    await syncRootDocId(projectId, selectedEntityId)

    updateProject({ rootDocId: selectedEntityId })
  }, [
    applyToHistory,
    fileTreeData,
    historyOt,
    projectId,
    selectedEntity,
    updateProject,
  ])

  const value = useMemo(
    () => ({
      canDelete: write && selectedEntityIds.size > 0 && !isRootFolderSelected,
      canBulkDelete:
        write && selectedEntityIds.size > 1 && !isRootFolderSelected,
      canRename: write && selectedEntityIds.size === 1 && !isRootFolderSelected,
      canCreate: write && selectedEntityIds.size < 2,
      ...state,
      parentFolderId,
      selectedEntity,
      isDuplicate,
      startRenaming,
      finishRenaming,
      startDeleting,
      finishDeleting,
      finishMoving,
      startCreatingFile,
      startCreatingFolder,
      finishCreatingFolder,
      startCreatingDocOrFile,
      startUploadingDocOrFile,
      finishCreatingDoc,
      finishCreatingLinkedFile,
      cancel,
      droppedFiles,
      setDroppedFiles,
      downloadPath,
      downloadFromSnapshot,
      downloadFromSnapshotNeedsNetwork,
      canSetRootDocId,
      setRootDocId,
    }),
    [
      cancel,
      downloadPath,
      droppedFiles,
      finishCreatingDoc,
      finishCreatingFolder,
      finishCreatingLinkedFile,
      finishDeleting,
      finishMoving,
      finishRenaming,
      isDuplicate,
      isRootFolderSelected,
      parentFolderId,
      selectedEntity,
      selectedEntityIds.size,
      startCreatingDocOrFile,
      startCreatingFile,
      startCreatingFolder,
      startDeleting,
      startRenaming,
      startUploadingDocOrFile,
      state,
      write,
      canSetRootDocId,
      setRootDocId,
      downloadFromSnapshot,
      downloadFromSnapshotNeedsNetwork,
    ]
  )

  return (
    <FileTreeActionableContext.Provider value={value}>
      {children}
    </FileTreeActionableContext.Provider>
  )
}

export function useFileTreeActionable() {
  const context = useContext(FileTreeActionableContext)

  if (!context) {
    throw new Error(
      'useFileTreeActionable is only available inside FileTreeActionableProvider'
    )
  }

  return context
}

function getSelectedParentFolderId(
  fileTreeData: Folder,
  selectedEntityIds: Set<string>,
  isRootFolderSelected: boolean
) {
  if (isRootFolderSelected) {
    return fileTreeData._id
  }

  // we expect only one entity to be selected in that case, so we pick the first
  const [selectedEntityId] = selectedEntityIds
  if (!selectedEntityId) {
    // in some cases no entities are selected. Return the root folder id then.
    return fileTreeData._id
  }

  const found = findInTree(fileTreeData, selectedEntityId)

  if (!found) {
    // if the entity isn't in the tree, return the root folder id.
    return fileTreeData._id
  }

  return found.type === 'folder' ? found.entity._id : found.parentFolderId
}

/**
 * Where a folder is now, as a pathname: what a local folder's move starts from.
 */
function folderPathnameOf(
  fileTreeData: Folder,
  found: FileTreeFindResult
): string {
  return pathnameInFolder(fileTreeData, found.parentFolderId, found.entity.name)
}

/**
 * The folders these entities are being taken out of, as pathnames.
 *
 * A folder is the prefix its contents' pathnames share, so the last entity under one
 * leaving is the folder itself going: the pathname that made it goes with the entity, and
 * nothing is left to build the folder from. The user asked for the entity to be moved or
 * deleted rather than for the folder to be, so the folder is kept among the ones that
 * live in this session.
 *
 * The root is left out: it is in the tree whether or not anything is in it, and the
 * pathname it stands for is the empty prefix all the others hang off.
 */
function vacatedFoldersOf(
  fileTreeData: Folder,
  founds: FileTreeFindResult[]
): string[] {
  return founds
    .map(found => folderPathOf(fileTreeData, found.parentFolderId))
    .filter(pathname => pathname !== '')
}

function validateCreate(
  fileTreeData: Folder,
  parentFolderId: string,
  entity: { name: string; endpoint: string }
) {
  if (!isCleanFilename(entity.name)) {
    return new InvalidFilenameError()
  }

  if (!isNameUniqueInFolder(fileTreeData, parentFolderId, entity.name)) {
    return new DuplicateFilenameError()
  }

  // check that the name of a file is allowed, if creating in the root folder
  const isMoveToRoot = parentFolderId === fileTreeData._id
  const isFolder = entity.endpoint === 'folder'
  if (isMoveToRoot && !isFolder && isBlockedFilename(entity.name)) {
    return new BlockedFilenameError()
  }
}

function validateRename(
  fileTreeData: Folder,
  found: { parentFolderId: string; path: string[]; type: string },
  newName: string
) {
  if (!isCleanFilename(newName)) {
    return new InvalidFilenameError()
  }

  if (!isNameUniqueInFolder(fileTreeData, found.parentFolderId, newName)) {
    return new DuplicateFilenameError()
  }

  const isTopLevel = found.path.length === 1
  const isFolder = found.type === 'folder'
  if (isTopLevel && !isFolder && isBlockedFilename(newName)) {
    return new BlockedFilenameError()
  }
}

function validateMove(
  fileTreeData: Folder,
  toFolderId: string,
  found: { entity: { name: string }; type: string },
  isMoveToRoot: boolean
) {
  if (!isNameUniqueInFolder(fileTreeData, toFolderId, found.entity.name)) {
    const error = new DuplicateFilenameMoveError()
    ;(error as DuplicateFilenameMoveError & { entityName: string }).entityName =
      found.entity.name
    return error
  }

  const isFolder = found.type === 'folder'
  if (isMoveToRoot && !isFolder && isBlockedFilename(found.entity.name)) {
    return new BlockedFilenameError()
  }
}
