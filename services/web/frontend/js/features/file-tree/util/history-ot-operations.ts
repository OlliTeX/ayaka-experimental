import OError from '@overleaf/o-error'
import {
  File,
  Operation,
  setMainPathnameOperations,
  Snapshot,
  hasDocumentMetadataFlag,
  setMainBibliographyPathnameOperations,
  DOCUMENT_METADATA_KEYS,
} from '@overleaf/editor-core'
import { Folder } from '../../../../../types/folder'
import { findInTreeOrThrow } from './find-in-tree'
import { dirname, pathInFolder } from './path'

/**
 * The operations that carry out a file-tree action on a project whose files
 * live in the history system. Every file is addressed by the pathname read off
 * the file tree.
 */

/** The pathname of an entity in the tree. */
function pathOf(fileTreeData: Folder, entityId: string): string {
  const path = pathInFolder(fileTreeData, entityId)
  if (path === null) {
    throw new OError('entity is not in the file tree', { entityId })
  }
  return path
}

/**
 * The pathname of a folder, which is `''` for the root: it is the prefix the other
 * pathnames hang off rather than a path of its own.
 */
export function folderPathOf(fileTreeData: Folder, folderId: string): string {
  return folderId === fileTreeData._id ? '' : pathOf(fileTreeData, folderId)
}

function join(parentPath: string, name: string): string {
  return parentPath ? `${parentPath}/${name}` : name
}

/**
 * The pathname an entity of `name` takes when added to a folder.
 */
export function pathnameInFolder(
  fileTreeData: Folder,
  folderId: string,
  name: string
): string {
  return join(folderPathOf(fileTreeData, folderId), name)
}

/**
 * The pathnames a file-tree entity stands for: its own, or — a folder having no
 * entity of its own in history, only the pathname prefix its contents share — those
 * of everything beneath it, at any depth.
 *
 * The trailing slash on that prefix is what keeps a sibling out of it: with the
 * folder `foo`, `foo-bar/a.tex` starts with `foo` but not with `foo/`.
 */
function pathnamesOf(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityId: string
): string[] {
  const path = pathOf(fileTreeData, entityId)
  if (findInTreeOrThrow(fileTreeData, entityId).type !== 'folder') {
    return [path]
  }
  const prefix = `${path}/`
  return snapshot
    .getFilePathnames()
    .filter(pathname => pathname.startsWith(prefix))
    .sort()
}

/**
 * Move one entity to `newPath`, which for a folder is a move of each of its contents
 * to the same place below `newPath` as it was below the folder.
 */
function moveEntity(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityId: string,
  newPath: string
): Operation[] {
  const path = pathOf(fileTreeData, entityId)
  return pathnamesOf(fileTreeData, snapshot, entityId).map(pathname =>
    Operation.moveFile(pathname, newPath + pathname.slice(path.length))
  )
}

export function renameOperations(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityId: string,
  newName: string
): Operation[] {
  const parentPath = dirname(fileTreeData, entityId) || ''
  return moveEntity(fileTreeData, snapshot, entityId, join(parentPath, newName))
}

export function moveOperations(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityIds: string[],
  toFolderId: string
): Operation[] {
  const toPath = folderPathOf(fileTreeData, toFolderId)
  return entityIds.flatMap(entityId => {
    const { name } = findInTreeOrThrow(fileTreeData, entityId).entity
    return moveEntity(fileTreeData, snapshot, entityId, join(toPath, name))
  })
}

/** Removing a file is a move to no pathname at all. */
export function deleteOperations(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityIds: string[]
): Operation[] {
  return entityIds.flatMap(entityId =>
    pathnamesOf(fileTreeData, snapshot, entityId).map(pathname =>
      Operation.removeFile(pathname)
    )
  )
}

/** The pathname history records as carrying a doc flag, if it records one. */
function flaggedPathname(
  snapshot: Snapshot,
  key: (typeof DOCUMENT_METADATA_KEYS)[number]
): string | undefined {
  return snapshot
    .getFilePathnames()
    .sort()
    .find(pathname =>
      hasDocumentMetadataFlag(snapshot.getFile(pathname)?.getMetadata(), key)
    )
}

/** The pathname history records as the project's root doc, if it records one. */
export function mainPathname(snapshot: Snapshot): string | undefined {
  return flaggedPathname(snapshot, 'main')
}

/** The pathname history records as the project's main bibliography, if it records one. */
export function mainBibliographyPathname(
  snapshot: Snapshot
): string | undefined {
  return flaggedPathname(snapshot, 'mainBibliography')
}

/**
 * Make one doc the project's root doc. The operations come from editor-core,
 * so projects created outside the editor are marked the same way.
 */
export function setMainDocOperations(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityId: string
): Operation[] {
  return setMainPathnameOperations(snapshot, pathOf(fileTreeData, entityId))
}

/** Make one doc the project's main bibliography. */
export function setMainBibliographyDocOperations(
  fileTreeData: Folder,
  snapshot: Snapshot,
  entityId: string
): Operation[] {
  return setMainBibliographyPathnameOperations(
    snapshot,
    pathOf(fileTreeData, entityId)
  )
}

/**
 * Add an empty doc.
 *
 * `{hash, stringLength}` deserialises to a `LazyStringFileData`, which is editable,
 * and that is what makes the rebuilt tree show this as a doc rather than as a binary
 * file.
 */
export function createDocOperations(
  fileTreeData: Folder,
  parentFolderId: string,
  name: string
): Operation[] {
  const pathname = pathnameInFolder(fileTreeData, parentFolderId, name)
  const file = File.fromRaw({
    hash: File.EMPTY_FILE_HASH,
    stringLength: 0,
  })!
  return [Operation.addFile(pathname, file)]
}
