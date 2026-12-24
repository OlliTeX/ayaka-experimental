import { useCallback } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { folderPathOf } from '@/features/file-tree/util/history-ot-operations'
import { Folder } from '../../../../../types/folder'

/**
 * Where an upload into a folder of a project is posted.
 *
 * The two file trees are addressed in entirely different ways, so every upload has to
 * name its destination the way the project's own tree names one -- the file tree's own
 * upload and the figure modal's alike. A tree that history owns has no folder entity to
 * upload into: a folder is the prefix its contents' pathnames share, so the server is
 * told that prefix and the version of the snapshot it was read from, which is what lets
 * it write to the file the user meant even if it has been renamed since. A tree in mongo
 * has a folder entity to address, and no pathname to offer. An upload with no folder
 * named at all goes to the project root, whichever tree it is.
 *
 * The endpoint is built per upload rather than once for the uploader that sends them,
 * because the version it carries has to be the one current when the upload starts: it is
 * what the server follows a rename by, and the project moves on while a modal is open.
 */

/** The endpoint, for a project described in full by the caller. */
export function uploadEndpoint({
  projectId,
  fileTreeData,
  targetFolderId,
  historyOt,
  snapshotVersion,
}: {
  projectId: string
  fileTreeData: Folder
  targetFolderId?: string
  historyOt: boolean
  snapshotVersion: number
}): string {
  const endpoint = `/project/${projectId}/upload`

  if (historyOt) {
    const params = new URLSearchParams({
      path: folderPathOf(fileTreeData, targetFolderId || fileTreeData._id),
      base_version: String(snapshotVersion),
    })
    return `${endpoint}?${params}`
  }

  if (targetFolderId) {
    return `${endpoint}?folder_id=${targetFolderId}`
  }

  return endpoint
}

/** The endpoint, for the project the editor has open. */
export function useUploadEndpoint(): (targetFolderId?: string) => string {
  const { projectId } = useProjectContext()
  const { fileTreeData } = useFileTreeData()
  const { historyOt, snapshotVersion } = useSnapshotContext()

  return useCallback(
    (targetFolderId?: string) =>
      uploadEndpoint({
        projectId,
        fileTreeData,
        targetFolderId,
        historyOt,
        snapshotVersion,
      }),
    [fileTreeData, historyOt, projectId, snapshotVersion]
  )
}
