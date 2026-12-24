import { useCallback } from 'react'
import OError from '@overleaf/o-error'
import { useProjectContext } from '@/shared/context/project-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { signalWithTimeout } from '@/utils/abort-signal'

/**
 * The project's files, and how to bring them up to date before reading them.
 *
 * Where history owns the file tree they are the editor's own snapshot, never a
 * fetched copy, and `files` is undefined until that snapshot has loaded.
 */
export function useProjectFiles() {
  const { projectSnapshot } = useProjectContext()
  const { historyOt, liveFiles, historyOtDocs } = useSnapshotContext()
  const { openDocs } = useEditorManagerContext()

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (historyOt) {
        if (!(await historyOtDocs.preloadDocs())) {
          throw new OError('docs could not be loaded')
        }
      } else {
        await openDocs.awaitBufferedOps(signalWithTimeout(signal, 5000))
        await projectSnapshot.refresh()
      }
    },
    [historyOt, historyOtDocs, openDocs, projectSnapshot]
  )

  return { files: historyOt ? liveFiles : projectSnapshot, refresh }
}
