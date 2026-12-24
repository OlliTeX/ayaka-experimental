import { Folder } from '../../../../../types/folder'
import { Doc } from '../../../../../types/doc'
import { FindResult, findEntityByPath, pathInFolder } from './path'
import { findInTree } from './find-in-tree'

/**
 * The entity an id from the project refers to in the tree on screen.
 *
 * An id the tree does not hold is taken as a mongo id and translated to a
 * pathname through mongo's file tree, where the project still has one. A
 * project whose file tree history owns has none, so a mongo id finds nothing
 * there.
 */
export function findEntityInTree(
  fileTreeData: Folder | undefined,
  mongoRootFolder: Folder | undefined,
  entityId: string
): FindResult | null {
  if (!fileTreeData) {
    return null
  }
  const found = findInTree(fileTreeData, entityId)
  if (found) {
    return found
  }
  const pathname = mongoRootFolder
    ? pathInFolder(mongoRootFolder, entityId)
    : null
  return pathname ? findEntityByPath(fileTreeData, pathname) : null
}

/** The doc that id refers to, or null if it is not one. See `findEntityInTree`. */
export function findDocInTree(
  fileTreeData: Folder | undefined,
  mongoRootFolder: Folder | undefined,
  docId: string
): Doc | null {
  const found = findEntityInTree(fileTreeData, mongoRootFolder, docId)
  return found?.type === 'doc' ? (found.entity as Doc) : null
}
