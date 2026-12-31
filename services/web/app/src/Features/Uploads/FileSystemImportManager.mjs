import fs from 'node:fs'
import Path from 'node:path'
import { callbackify } from 'node:util'
import { importedFileMetadata, safePathname } from '@overleaf/editor-core'
import { getStringLengthOfBuffer } from '@overleaf/editor-core/lib/blob_utils.js'
import EditorController from '../Editor/EditorController.mjs'
import Errors from '../Errors/Errors.js'
import FileTypeManager from './FileTypeManager.mjs'
import SafePath from '../Project/SafePath.mjs'
import HistoryBlobStore from '../History/HistoryBlobStore.mjs'
import { setContent } from '../History/HistoryOTContentManager.mjs'
import logger from '@overleaf/logger'
import OError from '@overleaf/o-error'

export default {
  addEntity: callbackify(addEntity),
  importDir: callbackify(importDir),
  importFile: callbackify(importDir),
  promises: {
    addEntity,
    addFileToHistory,
    importDir,
    importFile,
  },
}

async function addDoc(userId, projectId, folderId, name, lines, replace) {
  if (replace) {
    const doc = await EditorController.promises.upsertDoc(
      projectId,
      folderId,
      name,
      lines,
      'upload',
      userId
    )
    return doc
  } else {
    const doc = await EditorController.promises.addDoc(
      projectId,
      folderId,
      name,
      lines,
      'upload',
      userId
    )
    return doc
  }
}

async function addFile(userId, projectId, folderId, name, path, replace) {
  if (replace) {
    const file = await EditorController.promises.upsertFile(
      projectId,
      folderId,
      name,
      path,
      null,
      'upload',
      userId
    )
    return file
  } else {
    const file = await EditorController.promises.addFile(
      projectId,
      folderId,
      name,
      path,
      null,
      'upload',
      userId
    )
    return file
  }
}

async function addFolder(userId, projectId, folderId, name, path, replace) {
  const newFolder = await EditorController.promises.addFolder(
    projectId,
    folderId,
    name,
    'upload',
    userId
  )
  await addFolderContents(userId, projectId, newFolder._id, path, replace)
  return newFolder
}

async function addFolderContents(
  userId,
  projectId,
  parentFolderId,
  folderPath,
  replace
) {
  if (!(await _isSafeOnFileSystem(folderPath))) {
    logger.debug(
      { userId, projectId, parentFolderId, folderPath },
      'add folder contents is from symlink, stopping insert'
    )
    throw new Error('path is symlink')
  }
  const entries = (await fs.promises.readdir(folderPath)) || []
  for (const entry of entries) {
    if (FileTypeManager.shouldIgnore(entry)) {
      continue
    }
    await addEntity(
      userId,
      projectId,
      parentFolderId,
      entry,
      `${folderPath}/${entry}`,
      replace
    )
  }
}

async function addEntity(userId, projectId, folderId, name, fsPath, replace) {
  if (!(await _isSafeOnFileSystem(fsPath))) {
    logger.debug(
      { userId, projectId, folderId, fsPath },
      'add entry is from symlink, stopping insert'
    )
    throw new Error('path is symlink')
  }

  if (await FileTypeManager.promises.isDirectory(fsPath)) {
    const newFolder = await addFolder(
      userId,
      projectId,
      folderId,
      name,
      fsPath,
      replace
    )
    return newFolder
  }

  // Here, we cheat a little bit and provide the project path relative to the
  // folder, not the root of the project. This is because we don't know for sure
  // at this point what the final path of the folder will be. The project path
  // is still important for importFile() to be able to figure out if the file is
  // a binary file or an editable document.
  const projectPath = Path.join('/', name)
  const importInfo = await importFile(fsPath, projectPath)
  switch (importInfo.type) {
    case 'file': {
      const entity = await addFile(
        userId,
        projectId,
        folderId,
        name,
        importInfo.fsPath,
        replace
      )
      if (entity != null) {
        entity.type = 'file'
      }
      return entity
    }
    case 'doc': {
      const entity = await addDoc(
        userId,
        projectId,
        folderId,
        name,
        importInfo.lines,
        replace
      )
      if (entity != null) {
        entity.type = 'doc'
      }
      return entity
    }
    default: {
      throw new Error(`unknown import type: ${importInfo.type}`)
    }
  }
}

/**
 * Import the file at `fsPath` into a project whose files live in history,
 * wherever `pathname` has moved to since `baseVersion`.
 *
 * An editable file is written as content, so an upload over a doc keeps its
 * comments and records the difference as an edit (tracked, where track changes
 * is on). Anything else is written as a blob of the exact bytes.
 *
 * @param {string} fsPath
 * @param {object} destination
 * @param {string} destination.userId
 * @param {string} destination.projectId
 * @param {string} destination.historyId
 * @param {string} destination.pathname
 * @param {number} destination.baseVersion - the version `pathname` is taken from
 * @param {boolean} destination.trackChanges
 * @return {Promise<{pathname: string}>} the pathname written to
 */
async function addFileToHistory(
  fsPath,
  { userId, projectId, historyId, pathname, baseVersion, trackChanges }
) {
  // Checked here, the one place every file-system write into a history file
  // tree goes through: Path.join below would normalise a traversal away rather
  // than reject it.
  if (!safePathname.isClean(pathname)) {
    throw new Errors.InvalidNameError(`Invalid path: ${pathname}`)
  }

  // The filename alone decides doc vs binary, as for an upload into mongo.
  const importInfo = await importFile(fsPath, Path.join('/', pathname))
  const opts = { baseVersion, userId, source: 'upload' }

  if (importInfo.type === 'doc') {
    // Written from the normalised lines, not the bytes on disk.
    const content = importInfo.lines.join('\n')
    // Content history cannot hold as text -- too long for one operation, or
    // outside the basic multilingual plane -- is stored as a blob instead, which
    // makes the file a binary one. Checked here because an edit built from such
    // content would be rejected as it was applied.
    if (getStringLengthOfBuffer(Buffer.from(content)) !== null) {
      const { pathname: written } = await setContent(
        projectId,
        historyId,
        pathname,
        {
          ...opts,
          content,
          tracking: trackChanges ? { userId, ts: new Date() } : undefined,
        }
      )
      return { pathname: written }
    }
  }

  const blob = await new HistoryBlobStore(historyId).putFile(fsPath)
  const { pathname: written } = await setContent(
    projectId,
    historyId,
    pathname,
    { ...opts, blob, metadata: importedFileMetadata(new Date()) }
  )
  return { pathname: written }
}

async function _isSafeOnFileSystem(path) {
  // Use lstat() to ensure we don't follow symlinks. Symlinks from an
  // untrusted source are dangerous.
  const stat = await fs.promises.lstat(path)
  return stat.isFile() || stat.isDirectory()
}

async function importFile(fsPath, projectPath) {
  const stat = await fs.promises.lstat(fsPath)
  if (!stat.isFile()) {
    throw new OError("can't import file: not a regular file", { fsPath })
  }
  _validateProjectPath(projectPath)
  const filename = Path.basename(projectPath)

  const { binary, encoding } = await FileTypeManager.promises.getType(
    filename,
    fsPath,
    null
  )
  if (binary) {
    return new FileImport(projectPath, fsPath)
  } else {
    const content = await fs.promises.readFile(fsPath, encoding)
    // Handle Unix, DOS and classic Mac newlines
    const lines = content.split(/\r\n|\n|\r/)
    return new DocImport(projectPath, lines)
  }
}

async function importDir(dirPath) {
  const stat = await fs.promises.lstat(dirPath)
  if (!stat.isDirectory()) {
    throw new OError("can't import dir: not a directory", { dirPath })
  }
  const entries = []
  for await (const filePath of _walkDir(dirPath)) {
    const projectPath = Path.join('/', Path.relative(dirPath, filePath))
    const importInfo = await importFile(filePath, projectPath)
    entries.push(importInfo)
  }
  return entries
}

function _validateProjectPath(path) {
  if (!SafePath.isAllowedLength(path) || !SafePath.isCleanPath(path)) {
    throw new Errors.InvalidNameError(`Invalid path: ${path}`)
  }
}

async function* _walkDir(dirPath) {
  const entries = await fs.promises.readdir(dirPath)
  for (const entry of entries) {
    const entryPath = Path.join(dirPath, entry)
    if (FileTypeManager.shouldIgnore(entryPath)) {
      continue
    }

    // Use lstat() to ensure we don't follow symlinks. Symlinks from an
    // untrusted source are dangerous.
    const stat = await fs.promises.lstat(entryPath)
    if (stat.isFile()) {
      yield entryPath
    } else if (stat.isDirectory()) {
      yield* _walkDir(entryPath)
    }
  }
}

class FileImport {
  constructor(projectPath, fsPath) {
    this.type = 'file'
    this.projectPath = projectPath
    this.fsPath = fsPath
  }
}

class DocImport {
  constructor(projectPath, lines) {
    this.type = 'doc'
    this.projectPath = projectPath
    this.lines = lines
  }
}
