import { useCallback, useState, useEffect } from 'react'
import { useErrorBoundary } from 'react-error-boundary'
import { restoreProjectToVersion } from '../../services/api'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useHistoryContext } from '../history-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { pathInFolder } from '@/features/file-tree/util/path'
import { findRestoredEntity, pickRestoredFile } from './restored-entity'
import { RestoreProjectResponse } from '../../services/types/restore-file'

const RESTORE_PROJECT_TIMEOUT = 3000

type RestorationState =
  | 'initial'
  | 'restoring'
  | 'waitingForFileTree'
  | 'restored'
  | 'error'
  | 'timedOut'

export const useRestoreProject = () => {
  const { showBoundary } = useErrorBoundary()
  const { restoreView } = useLayoutContext()

  const [restorationState, setRestorationState] =
    useState<RestorationState>('initial')
  const { selection } = useHistoryContext()
  const { openDocWithId, openFileWithId, getCurrentDocumentId } =
    useEditorManagerContext()
  const { fileTreeData } = useFileTreeData()
  const [restoredEntities, setRestoredEntities] =
    useState<RestoreProjectResponse | null>(null)

  useEffect(() => {
    if (restorationState !== 'waitingForFileTree' || !restoredEntities) {
      return
    }

    // try to open what was open before restore
    const openDocId = getCurrentDocumentId()
    const openPathname = openDocId
      ? pathInFolder(fileTreeData, openDocId)
      : null

    const restored = pickRestoredFile(
      restoredEntities,
      openPathname ?? selection.selectedFile?.pathname
    )

    // nothing to reopen: an empty restore is done as soon as it lands
    if (!restored) {
      setRestorationState('restored')
      restoreView()
      return
    }

    const result = findRestoredEntity(fileTreeData, restored)
    if (!result) return // wait for the file tree to catch up

    if (result.type === 'doc') {
      openDocWithId(result.entity._id)
    } else {
      openFileWithId(result.entity._id)
    }
    setRestorationState('restored')
    restoreView()
  }, [
    fileTreeData,
    restoredEntities,
    openDocWithId,
    openFileWithId,
    getCurrentDocumentId,
    restoreView,
    restorationState,
    selection.selectedFile?.pathname,
  ])

  useEffect(() => {
    if (restorationState !== 'waitingForFileTree') return

    const timer = window.setTimeout(() => {
      setRestorationState('timedOut')
      showBoundary(new Error('timed out'))
    }, RESTORE_PROJECT_TIMEOUT)

    return () => {
      window.clearTimeout(timer)
    }
  }, [restorationState, showBoundary])

  const restoreProject = useCallback(
    (projectId: string, version: number) => {
      setRestorationState('restoring')
      // Cleared so the effect above does not act on a previous restore's
      // entities before this one's response arrives.
      setRestoredEntities(null)
      restoreProjectToVersion(projectId, version)
        .then((res: RestoreProjectResponse) => {
          setRestoredEntities(res)
          setRestorationState('waitingForFileTree')
        })
        .catch(err => {
          setRestorationState('error')
          showBoundary(err)
        })
    },
    [showBoundary]
  )

  return {
    restorationState,
    restoreProject,
    isRestoring:
      restorationState === 'restoring' ||
      restorationState === 'waitingForFileTree',
  }
}
