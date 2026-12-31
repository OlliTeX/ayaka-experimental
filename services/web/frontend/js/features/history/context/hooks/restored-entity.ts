import { findInTree } from '@/features/file-tree/util/find-in-tree'
import { findEntityByPath } from '@/features/file-tree/util/path'
import {
  isRestoredPath,
  isRestoredPaths,
} from '../../services/types/restore-file'
import type {
  RestoreFileResponse,
  RestoreProjectResponse,
} from '../../services/types/restore-file'
import type { Folder } from '../../../../../../types/folder'

export function findRestoredEntity(
  fileTreeData: Folder,
  restored: RestoreFileResponse
) {
  if (isRestoredPath(restored)) {
    const result = findEntityByPath(fileTreeData, restored.path)
    return result?.type === 'folder' ? null : result
  }
  return findInTree(fileTreeData, restored.id)
}

/** @param preferredPath the pathname the user was looking at */
export function pickRestoredFile(
  restored: RestoreProjectResponse,
  preferredPath: string | undefined
): RestoreFileResponse | null {
  if (isRestoredPaths(restored)) {
    const path =
      restored.paths.find(path => path === preferredPath) ?? restored.paths[0]
    return path == null ? null : { path, version: restored.version }
  }
  return (
    restored.find(entity => entity.path === preferredPath) ??
    restored[0] ??
    null
  )
}
