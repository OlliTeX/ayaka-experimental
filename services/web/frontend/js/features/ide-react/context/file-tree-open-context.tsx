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
import { useProjectContext } from '@/shared/context/project-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { useEditorPropertiesContext } from '@/features/ide-react/context/editor-properties-context'
import {
  FileTreeDocumentFindResult,
  FileTreeFileRefFindResult,
  FileTreeFindResult,
} from '@/features/ide-react/types/file-tree'
import { debugConsole } from '@/utils/debugging'
import { convertFileRefToBinaryFile } from '@/features/ide-react/util/file-view'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { findInTree } from '@/features/file-tree/util/find-in-tree'
import { BinaryFile } from '@/features/file-view/types/binary-file'
import { sendMB } from '@/infrastructure/event-tracking'
import { FileRef } from '../../../../../types/file-ref'
import { useLayoutContext } from '@/shared/context/layout-context'
import { isVisualEditorAvailable } from '@/features/source-editor/utils/visual-editor'
import { isMarkdownFile } from '@/features/source-editor/utils/file'

/**
 * Whether `after` is a different file at the same pathname: a new hash (what
 * the file view fetches by) or a new `importedAt` (a linked file refreshed
 * onto identical content). The rest is re-rendered from the tree anyway.
 */
function replacesFile(before: FileRef | BinaryFile, after: FileRef): boolean {
  return (
    before.hash !== after.hash ||
    before.linkedFileData?.importedAt !== after.linkedFileData?.importedAt
  )
}

const FileTreeOpenContext = createContext<
  | {
      selectedEntityCount: number
      openEntity: FileTreeDocumentFindResult | FileTreeFileRefFindResult | null
      handleFileTreeInit: () => void
      handleFileTreeSelect: (selectedEntities: FileTreeFindResult[]) => void
      handleFileTreeDelete: (entity: FileTreeFindResult) => void
      fileTreeExpanded: boolean
      toggleFileTreeExpanded: () => void
      expandFileTree: () => void
      collapseFileTree: () => void
    }
  | undefined
>(undefined)

export const FileTreeOpenProvider: FC<React.PropsWithChildren> = ({
  children,
}) => {
  const { project } = useProjectContext()
  const rootDocId = project?.rootDocId
  const projectOwner = project?.owner?._id
  const { eventEmitter, projectJoined } = useIdeReactContext()
  const { openDocWithId, openInitialDoc } = useEditorManagerContext()
  const { currentDocumentId } = useEditorOpenDocContext()
  const { showVisualForFile } = useEditorPropertiesContext()
  const { setOpenFile } = useLayoutContext()
  const { fileTreeData } = useFileTreeData()
  const { historyOt, historyOtReady, resolveInitialRootDoc } =
    useSnapshotContext()
  const [openEntity, setOpenEntity] = useState<
    FileTreeDocumentFindResult | FileTreeFileRefFindResult | null
  >(null)
  const [selectedEntityCount, setSelectedEntityCount] = useState(0)
  const [fileTreeReady, setFileTreeReady] = useState(false)

  // NOTE: Only used in editor redesign
  const [fileTreeExpanded, setFileTreeExpanded] = useState(true)

  const toggleFileTreeExpanded = useCallback(() => {
    setFileTreeExpanded(prev => !prev)
  }, [])

  const expandFileTree = useCallback(() => {
    setFileTreeExpanded(true)
  }, [])

  const collapseFileTree = useCallback(() => {
    setFileTreeExpanded(false)
  }, [])

  const handleFileTreeInit = useCallback(() => {
    setFileTreeReady(true)
  }, [])

  // Open a document in the editor when one is selected in the file tree
  const handleFileTreeSelect = useCallback(
    (selectedEntities: FileTreeFindResult[]) => {
      debugConsole.log('File tree selection changed', selectedEntities)
      setSelectedEntityCount(selectedEntities.length)
      if (selectedEntities.length !== 1) {
        setOpenEntity(null)
        return
      }
      const [selected] = selectedEntities

      if (selected.type === 'folder') {
        return
      }

      setOpenEntity(selected)
      const editorMode =
        isVisualEditorAvailable(selected.entity.name) &&
        showVisualForFile(selected.entity.name)
          ? 'visual'
          : 'code'

      if (selected.type === 'doc' && fileTreeReady) {
        openDocWithId(selected.entity._id, { keepCurrentView: true })
        if (selected.entity.name.endsWith('.bib')) {
          sendMB('open-bib-file', {
            projectOwner,
            isSampleFile: selected.entity.name === 'sample.bib',
            linkedFileProvider: null,
            editorMode,
          })
        }
        if (isMarkdownFile(selected.entity.name)) {
          sendMB('open-md-file', {
            projectOwner,
            editorMode,
          })
        }
      }
      // Keep openFile scope value in sync with the file tree
      const openFile =
        selected.type === 'fileRef'
          ? convertFileRefToBinaryFile(selected.entity)
          : null
      setOpenFile(openFile)
      if (openFile) {
        if (selected?.entity?.name?.endsWith('.bib')) {
          sendMB('open-bib-file', {
            projectOwner,
            isSampleFile: false,
            linkedFileProvider: (selected.entity as FileRef).linkedFileData
              ?.provider,
            editorMode,
          })
        }
        window.dispatchEvent(new CustomEvent('file-view:file-opened'))
      }
    },
    [fileTreeReady, openDocWithId, projectOwner, setOpenFile, showVisualForFile]
  )

  // Leave the doc that has been removed from under the editor.
  //
  // `handleFileTreeDelete` below does this for a tree that comes from mongo, on the
  // `removeEntity` socket event -- which a history write never produces. Without
  // this the editor stays on a file the snapshot no longer has: the tree entry is
  // gone, and the next keystroke fails to apply and is reported as the doc being
  // out of sync with history, for a doc that was simply deleted.
  useEffect(() => {
    const onRenamed = (
      event: CustomEvent<[{ pathname: string; newPathname: string }[]]>
    ) => {
      const [moves] = event.detail
      const removed = moves.some(
        move => move.newPathname === '' && move.pathname === currentDocumentId
      )
      if (removed && rootDocId && rootDocId !== currentDocumentId) {
        openDocWithId(rootDocId)
      }
    }
    eventEmitter.on('docs:renamed', onRenamed)
    return () => {
      eventEmitter.off('docs:renamed', onRenamed)
    }
  }, [eventEmitter, currentDocumentId, openDocWithId, rootDocId])

  const handleFileTreeDelete = useCallback(
    (entity: FileTreeFindResult, isFileRestore?: boolean) => {
      eventEmitter.emit('entity:deleted', entity)
      // Select the root document if the current document was deleted and delete is not part of a file restore
      if (!isFileRestore && entity.entity._id === currentDocumentId) {
        openDocWithId(rootDocId!)
      }
    },
    [eventEmitter, currentDocumentId, openDocWithId, rootDocId]
  )

  // Follow what the editor is showing through a change to the tree.
  //
  // An entity only becomes the open one when the selection changes, which is enough
  // while a change arrives as a new entity to select. Where an entity's id is its
  // pathname neither holds: a file is replaced without its id changing — refreshing a
  // linked file in a project whose file tree lives in history writes new content at the
  // same pathname — and a doc that is renamed or moved keeps nothing of the id it had.
  // So nothing would re-derive what is being shown, and the view would go on displaying
  // the content it already had, or report a doc as no longer open while the editor is
  // still on it. The doc the editor holds is where a renamed one went.
  //
  // Both are followed for a file: the file view is rendered from `openEntity`, while
  // `openFile` is what the layout reports as open.
  useEffect(() => {
    setOpenEntity(open => {
      if (open?.type === 'doc') {
        if (findInTree(fileTreeData, open.entity._id)) {
          return open
        }
        const moved = currentDocumentId
          ? findInTree(fileTreeData, currentDocumentId)
          : null
        return moved?.type === 'doc' ? moved : open
      }
      if (open?.type !== 'fileRef') {
        return open
      }
      const found = findInTree(fileTreeData, open.entity._id)
      if (found?.type !== 'fileRef') {
        return open
      }
      return replacesFile(open.entity, found.entity) ? found : open
    })
    setOpenFile(open => {
      if (!open) {
        return open
      }
      const found = findInTree(fileTreeData, open.id)
      if (found?.type !== 'fileRef') {
        return open
      }
      return replacesFile(open, found.entity)
        ? convertFileRefToBinaryFile(found.entity)
        : open
    })
  }, [currentDocumentId, fileTreeData, setOpenFile])

  // Open a document once the file tree and project are ready.
  //
  // `historyOtReady` as well, because a history tree is a stub root folder until the
  // snapshot arrives: the tree reports itself ready on the stub, and joining the
  // project has nothing to do with the bootstrap that fills it, so without this the
  // one shot is spent looking for the doc in an empty tree.
  // Which doc the project opens on, where history owns the file tree: asked of the
  // snapshot rather than taken from the project, because there `rootDocId` is only the
  // fallback -- what history records is the answer, and it reaches the project through
  // a state update that cannot land before this one shot is spent.
  const [initialDoc, setInitialDoc] = useState<{ pathname?: string }>()
  const initialResolveStartedRef = useRef(false)
  const initialOpenDoneRef = useRef(false)
  useEffect(() => {
    if (initialOpenDoneRef.current) return
    if (!fileTreeReady || !projectJoined || !historyOtReady) return

    if (!historyOt) {
      initialOpenDoneRef.current = true
      openInitialDoc(rootDocId)
      return
    }

    // A doc the user opened while the resolution below was running is the one they
    // want; the project's own is only what to start on when they have chosen nothing.
    if (currentDocumentId) {
      initialOpenDoneRef.current = true
      return
    }

    if (!initialResolveStartedRef.current) {
      initialResolveStartedRef.current = true
      resolveInitialRootDoc(rootDocId)
        .then(pathname => setInitialDoc({ pathname }))
        .catch(error => {
          debugConsole.error(error)
          setInitialDoc({})
        })
    }
    if (!initialDoc) return

    // Held back until the file tree can answer for the pathname. The two do not arrive
    // together: an entity in a tree built from history is named by its pathname, and
    // the tree is rebuilt from the snapshot a render after the snapshot itself lands,
    // so the doc can be resolved while the tree is still the empty stub -- and looking
    // it up there opens nothing and spends the shot. This effect runs again on each
    // rebuild, `openInitialDoc` changing with the tree.
    const { pathname } = initialDoc
    if (pathname && !findInTree(fileTreeData, pathname)) return
    initialOpenDoneRef.current = true
    openInitialDoc(pathname)
  }, [
    currentDocumentId,
    fileTreeData,
    fileTreeReady,
    historyOt,
    historyOtReady,
    initialDoc,
    openInitialDoc,
    projectJoined,
    resolveInitialRootDoc,
    rootDocId,
  ])

  const value = useMemo(() => {
    return {
      selectedEntityCount,
      openEntity,
      handleFileTreeInit,
      handleFileTreeSelect,
      handleFileTreeDelete,
      fileTreeExpanded,
      toggleFileTreeExpanded,
      expandFileTree,
      collapseFileTree,
    }
  }, [
    handleFileTreeDelete,
    handleFileTreeInit,
    handleFileTreeSelect,
    openEntity,
    selectedEntityCount,
    fileTreeExpanded,
    toggleFileTreeExpanded,
    expandFileTree,
    collapseFileTree,
  ])

  return (
    <FileTreeOpenContext.Provider value={value}>
      {children}
    </FileTreeOpenContext.Provider>
  )
}

export const useFileTreeOpenContext = () => {
  const context = useContext(FileTreeOpenContext)

  if (!context) {
    throw new Error(
      'useFileTreeOpenContext is only available inside FileTreeOpenProvider'
    )
  }

  return context
}
