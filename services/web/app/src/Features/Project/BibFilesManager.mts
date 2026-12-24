import Path from 'node:path'
import { Project } from '../../models/Project.mjs'
import { promises as EditorController } from '../Editor/EditorController.mjs'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import Errors from '../Errors/Errors.js'
import ProjectEntityHandler from './ProjectEntityHandler.mjs'
import ProjectGetter from './ProjectGetter.mjs'
import ProjectLocator from './ProjectLocator.mjs'

/** Name a bib file created for a project is given, before its extension. */
const DEFAULT_BIB_FILE_NAME = 'references'

/** How many variations of that name to try before giving up. */
const MAX_BIB_FILE_NAME_ATTEMPTS = 10

/** An editable .bib file in a project. */
export type BibFile = {
  name: string
  id: string
  path: string
}

export function isPathValidForBibFile(docPath: string): boolean {
  return Path.extname(docPath).toLowerCase() === '.bib'
}

/**
 * Records which doc is the project's main bibliography, the .bib file
 * references added to the project are written to.
 */
export async function setMainBibFile(
  projectId: string,
  docId: string
): Promise<void> {
  if (projectId == null || docId == null) {
    throw new Errors.InvalidError('missing arguments (project or doc)')
  }
  const docPath =
    await ProjectEntityHandler.promises.getDocPathByProjectIdAndDocId(
      projectId,
      docId
    )
  if (!isPathValidForBibFile(docPath)) {
    throw new Errors.UnsupportedFileTypeError(
      'invalid file extension for main bibliography doc'
    )
  }
  await Project.updateOne(
    { _id: projectId },
    { mainBibliographyDoc_id: docId }
  ).exec()
  EditorRealTimeController.emitToRoom(
    projectId,
    'mainBibliographyDocUpdated',
    docId
  )
}

/**
 * The project's editable .bib files, in the order the file tree holds them.
 *
 * A .bib the project keeps as a file rather than a doc — one too large or too
 * binary to edit, or a linked file — is not among them, having no content that
 * can be written to.
 */
async function getEditableBibFiles(projectId: string): Promise<BibFile[]> {
  const { docs } = await ProjectEntityHandler.promises.getAllEntities(projectId)
  const bibFiles: BibFile[] = []
  for (const { doc, path } of docs) {
    if (isPathValidForBibFile(path)) {
      bibFiles.push({ name: doc.name, id: doc._id.toString(), path })
    }
  }
  return bibFiles
}

/**
 * The bib file `mainBibFileId` names, falling back to the project's first
 * editable .bib file, and null when it has none.
 *
 * The setting is only ever pointed at a doc, but is never cleared, so it can
 * name one the project no longer has: deleted, or grown past the size a doc can
 * be and kept as a file since. That is treated as no setting at all.
 */
async function findExistingBibFile(
  projectId: string,
  mainBibFileId: string | undefined
): Promise<BibFile | null> {
  if (mainBibFileId) {
    try {
      const { path, element } = await ProjectLocator.promises.findElement({
        type: 'doc',
        project_id: projectId,
        element_id: mainBibFileId,
      })
      return { name: element.name, id: mainBibFileId, path: path.fileSystem }
    } catch (err) {
      if (!(err instanceof Errors.NotFoundError)) {
        throw err
      }
    }
  }
  const bibFiles = await getEditableBibFiles(projectId)
  return bibFiles[0] ?? null
}

/**
 * An empty bib file at the project's root, under the first free of
 * references.bib, references-2.bib, and so on.
 *
 * The name is claimed by the insert itself, under the project's lock, so a name
 * taken between the attempts is reported rather than written over. A taken name
 * is skipped: whatever holds it is either a bib file this would have found
 * already, or something it cannot write to.
 */
async function createMainBibFile(
  projectId: string,
  userId: string,
  source: string
): Promise<BibFile> {
  for (let i = 1; i <= MAX_BIB_FILE_NAME_ATTEMPTS; i++) {
    const name =
      i === 1
        ? `${DEFAULT_BIB_FILE_NAME}.bib`
        : `${DEFAULT_BIB_FILE_NAME}-${i}.bib`
    try {
      const doc = await EditorController.addDoc(
        projectId,
        null,
        name,
        [],
        source,
        userId
      )
      return { name: doc.name, id: doc._id.toString(), path: `/${name}` }
    } catch (err) {
      if (!(err instanceof Errors.DuplicateNameError)) {
        throw err
      }
    }
  }
  throw new Error('could not generate a unique bib file path')
}

/**
 * The .bib file to add references to, creating an empty one when the project
 * has none.
 *
 * The project's main bibliography setting is pointed at whatever this resolves
 * to, so that later additions go to the same file rather than following a
 * fallback the file tree can change underneath them, and so that the project
 * settings show the user where their references are going.
 */
export async function getOrCreateMainBibFile(
  projectId: string,
  userId: string,
  source: string
): Promise<BibFile> {
  const { mainBibliographyDoc_id: mainBibFileId } =
    await ProjectGetter.promises.getProject(projectId, {
      mainBibliographyDoc_id: 1,
    })
  // Stored as an ObjectId, and compared below against ids read back as strings.
  const currentId = mainBibFileId?.toString()

  let bibFile = await findExistingBibFile(projectId, currentId)
  if (bibFile == null) {
    bibFile = await createMainBibFile(projectId, userId, source)
  }

  if (bibFile.id !== currentId) {
    await setMainBibFile(projectId, bibFile.id)
  }
  return bibFile
}
