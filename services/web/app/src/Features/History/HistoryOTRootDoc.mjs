import { isDocumentMetadata } from '@overleaf/editor-core'
import ProjectEntityHandler from '../Project/ProjectEntityHandler.mjs'

/**
 * The pathname of a history-backed project's root doc in `snapshot`, relative to
 * the project root, or undefined when it has none.
 *
 * @param {object} project - with `rootDoc_id` and `rootFolder`, for projects
 *        migrated before history recorded their root doc
 * @param {import('@overleaf/editor-core').Snapshot} snapshot
 * @return {Promise<string | undefined>}
 */
export async function getRootDocPathname(project, snapshot) {
  const flaggedPath = snapshot.getPathnameWithDocFlag('main')
  if (flaggedPath) {
    return flaggedPath
  }
  if (!project.rootDoc_id) {
    return undefined
  }
  const mongoPath =
    await ProjectEntityHandler.promises.getDocPathFromProjectByDocId(
      project,
      project.rootDoc_id
    )
  if (!mongoPath) {
    return undefined
  }
  // The frozen mongo tree can name a doc that has since moved or gone in history.
  const pathname = mongoPath.replace(/^\//, '')
  const file = snapshot.getFile(pathname)
  return file?.isEditable() && isDocumentMetadata(file.getMetadata())
    ? pathname
    : undefined
}
