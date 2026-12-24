import { Folder } from '../../../../../types/folder'

/**
 * Placing the folders that exist only in this session into the tree, and
 * following pathname changes through them. `HistoryOtLocalFolders` says why
 * they exist.
 */

/** A folder's pathname change, `to: null` for a folder that is going away. */
export type LocalFolderMove = {
  from: string
  to: string | null
}

/**
 * Add the folders at `pathnames` to a tree built from the snapshot.
 *
 * A folder's id is its pathname, as for one the snapshot produced, so it keeps
 * its selection and expansion when its first file arrives. A folder whose name
 * is taken by a file at the same level (another client can do that) is
 * skipped: two entities of one name in one folder is worse than the folder not
 * showing.
 *
 * TODO: only this tab's own moves and deletes reach the folders (see
 * `movedLocalFolders`), not another client's. A folder stays at its pathname when
 * another client renames or deletes a folder above it, so the old parent shows
 * here again, and a file another client puts at its pathname hides it only until
 * that file goes. A load meets the same with folders kept from before the
 * snapshot moved on.
 */
export function withLocalFolders(
  rootFolder: Folder,
  pathnames: string[],
  createFolder: (id: string, name: string) => Folder
): Folder {
  for (const pathname of pathnames) {
    let folder: Folder | undefined = rootFolder
    let path = ''
    for (const name of pathname.split('/')) {
      path = path ? `${path}/${name}` : name
      folder = ensureFolder(folder, path, name, createFolder)
      if (!folder) break
    }
  }
  return rootFolder
}

function ensureFolder(
  parent: Folder,
  path: string,
  name: string,
  createFolder: (id: string, name: string) => Folder
): Folder | undefined {
  const existing = parent.folders.find(folder => folder.name === name)
  if (existing) return existing
  if (
    parent.docs.some(doc => doc.name === name) ||
    parent.fileRefs.some(fileRef => fileRef.name === name)
  ) {
    return undefined
  }
  const folder = createFolder(path, name)
  parent.folders.push(folder)
  return folder
}

/** Add a folder, or answer the same list if it is already there. */
export function addedLocalFolder(
  pathnames: string[],
  pathname: string
): string[] {
  if (pathnames.includes(pathname)) return pathnames
  return [...pathnames, pathname].sort()
}

/**
 * Add several folders, or answer the same list if every one of them is already there.
 *
 * The same list rather than an equal one for the reason `movedLocalFolders` answers one:
 * the tree is rebuilt whenever this changes, and folders the list already holds say
 * nothing new. Which is most of what is asked of this — a folder a file was taken out of
 * is asked for whether or not the folder has anything left in it.
 */
export function keptLocalFolders(
  pathnames: string[],
  kept: string[]
): string[] {
  return kept.reduce(
    (current, pathname) => addedLocalFolder(current, pathname),
    pathnames
  )
}

/** The folders no file is under: the ones that exist nowhere but here. */
export function emptyLocalFolders(
  pathnames: string[],
  filePathnames: string[]
): string[] {
  return pathnames.filter(
    pathname => !filePathnames.some(file => file.startsWith(`${pathname}/`))
  )
}

/**
 * Follow one folder's pathname change through the list, down to everything
 * below it. The trailing slash keeps `foo-bar` out of a move of `foo`.
 *
 * Returns the same list when the folder is not in it, so the tree is not
 * rebuilt for nothing.
 */
export function movedLocalFolders(
  pathnames: string[],
  { from, to }: LocalFolderMove
): string[] {
  const prefix = `${from}/`
  const isMoving = (pathname: string) =>
    pathname === from || pathname.startsWith(prefix)
  if (!pathnames.some(isMoving)) return pathnames

  const moved: string[] = []
  for (const pathname of pathnames) {
    if (!isMoving(pathname)) {
      moved.push(pathname)
    } else if (to !== null) {
      moved.push(to + pathname.slice(from.length))
    }
  }
  return moved.sort()
}
