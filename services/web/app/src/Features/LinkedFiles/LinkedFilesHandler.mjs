import fs from 'node:fs'
import mongodb from 'mongodb-legacy'
import { Blob } from '@overleaf/editor-core'
import FileWriter from '../../infrastructure/FileWriter.mjs'
import EditorController from '../Editor/EditorController.mjs'
import ProjectLocator from '../Project/ProjectLocator.mjs'
import { Project } from '../../models/Project.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import HistoryManager from '../History/HistoryManager.mjs'
import HistoryBlobStore from '../History/HistoryBlobStore.mjs'
import { setContent } from '../History/HistoryOTContentManager.mjs'
import LinkedFilesErrors from './LinkedFilesErrors.mjs'
import { callbackifyAll } from '@overleaf/promise-utils'

/**
 * @import { File } from '@overleaf/editor-core'
 */

/**
 * Where an import writes the file it produces: a folder of the project tree in
 * mongo, or a pathname in the project's history, as of the version the caller
 * took it from.
 *
 * @typedef {{parentFolderId: string} | {pathname: string, baseVersion: number}} Destination
 */

const { ObjectId } = mongodb

const { ProjectNotFoundError, V1ProjectNotFoundError, BadDataError } =
  LinkedFilesErrors

/**
 * Commit a blob as the content of a pathname, so what lands is byte for byte
 * what was imported. A linked file is a snapshot of a remote resource, so no
 * diff and no tracked changes carry over.
 *
 * @param {string} projectId
 * @param {string} historyId
 * @param {{pathname: string, baseVersion: number}} destination
 * @param {Blob} blob
 * @param {object} linkedFileData
 * @param {string} userId
 * @return {Promise<{_id: null}>} no id, as history addresses the file by its
 *         pathname
 */
async function _setContentInHistory(
  projectId,
  historyId,
  destination,
  blob,
  linkedFileData,
  userId
) {
  await setContent(projectId, historyId, destination.pathname, {
    baseVersion: destination.baseVersion,
    blob,
    // The snapshot metadata is the only record of the link, so it keeps every
    // key, including the build_id and clsiServerId that
    // ProjectOutputFileAgent._validate needs and buildFileMetadataForHistory
    // drops.
    metadata: linkedFileData,
    userId,
    source: 'upload',
  })
  return { _id: null }
}

/**
 * @param {string} projectId
 * @param {string} fsPath
 * @param {object} linkedFileData
 * @param {{pathname: string, baseVersion: number}} destination
 * @param {string} userId
 * @return {Promise<{_id: null}>}
 */
async function _importToHistory(
  projectId,
  fsPath,
  linkedFileData,
  destination,
  userId
) {
  const historyId = await HistoryManager.promises.getHistoryId(projectId)
  const blob = await new HistoryBlobStore(historyId).putFile(fsPath)

  return await _setContentInHistory(
    projectId,
    historyId,
    destination,
    blob,
    linkedFileData,
    userId
  )
}

/**
 * @param {string} projectId
 * @param {string} fsPath
 * @param {object} linkedFileData
 * @param {string} name
 * @param {Destination} destination
 * @param {string} userId
 */
async function _writeToDestination(
  projectId,
  fsPath,
  linkedFileData,
  name,
  destination,
  userId
) {
  if ('pathname' in destination) {
    return await _importToHistory(
      projectId,
      fsPath,
      linkedFileData,
      destination,
      userId
    )
  }
  return await EditorController.promises.upsertFile(
    projectId,
    destination.parentFolderId,
    name,
    fsPath,
    linkedFileData,
    'upload',
    userId
  )
}

const LinkedFilesHandler = {
  async getFileById(projectId, fileId) {
    const { element, path, folder } = await ProjectLocator.promises.findElement(
      {
        project_id: projectId,
        element_id: fileId,
        type: 'file',
      }
    )
    return { file: element, path, parentFolder: folder }
  },

  async getSourceProject(data) {
    const projection = { _id: 1, name: 1, overleaf: 1 } // include the historyId for future use
    if (data.v1_source_doc_id != null) {
      // v1_source_doc_id must be a string or a number.
      if (
        typeof data.v1_source_doc_id !== 'string' &&
        typeof data.v1_source_doc_id !== 'number'
      ) {
        throw new BadDataError('invalid v1_source_doc_id')
      }
      const project = await Project.findOne(
        { 'overleaf.id': data.v1_source_doc_id },
        projection
      ).exec()

      if (project == null) {
        throw new V1ProjectNotFoundError()
      }

      return project
    } else if (data.source_project_id != null) {
      // source_project_id must be a plain ObjectId string.
      if (
        typeof data.source_project_id !== 'string' ||
        !ObjectId.isValid(data.source_project_id)
      ) {
        throw new BadDataError('invalid source_project_id')
      }
      const project = await ProjectGetter.promises.getProject(
        data.source_project_id,
        projection
      )

      if (project == null) {
        throw new ProjectNotFoundError()
      }

      return project
    } else {
      throw new BadDataError('neither v1 nor v2 id present')
    }
  },

  /**
   * @param {string} projectId
   * @param {import('node:stream').Readable} readStream
   * @param {object} linkedFileData
   * @param {string} name
   * @param {Destination} destination
   * @param {string} userId
   */
  async importFromStream(
    projectId,
    readStream,
    linkedFileData,
    name,
    destination,
    userId
  ) {
    const fsPath = await FileWriter.promises.writeStreamToDisk(
      projectId + '_linked-files-handler-stream',
      readStream
    )

    try {
      return await _writeToDestination(
        projectId,
        fsPath,
        linkedFileData,
        name,
        destination,
        userId
      )
    } finally {
      await fs.promises.unlink(fsPath).catch(() => {})
    }
  },

  /**
   * @param {string} projectId
   * @param {string} content
   * @param {object} linkedFileData
   * @param {string} name
   * @param {Destination} destination
   * @param {string} userId
   */
  async importContent(
    projectId,
    content,
    linkedFileData,
    name,
    destination,
    userId
  ) {
    const fsPath = await FileWriter.promises.writeContentToDisk(
      projectId + '_linked-files-handler-content',
      content
    )

    try {
      return await _writeToDestination(
        projectId,
        fsPath,
        linkedFileData,
        name,
        destination,
        userId
      )
    } finally {
      await fs.promises.unlink(fsPath).catch(() => {})
    }
  },

  /**
   * Import a file of another project's history by copying its blob, so no
   * bytes travel through web.
   *
   * @param {string} projectId
   * @param {string} sourceHistoryId
   * @param {File} sourceFile - the source file, as the source snapshot has it
   * @param {object} linkedFileData
   * @param {{pathname: string, baseVersion: number}} destination
   * @param {string} userId
   * @return {Promise<{_id: null}>}
   */
  async importBlobFromHistory(
    projectId,
    sourceHistoryId,
    sourceFile,
    linkedFileData,
    destination,
    userId
  ) {
    const historyId = await HistoryManager.promises.getHistoryId(projectId)
    const hash = sourceFile.getHash()
    await HistoryManager.promises.copyBlob(sourceHistoryId, historyId, hash)

    // Only one length reaches the snapshot: the string length for an editable
    // file, the byte length otherwise (see FileData.createLazyFromBlobs). The
    // other is a stand-in that gets dropped.
    const blob = new Blob(
      hash,
      sourceFile.getByteLength(),
      sourceFile.isEditable() ? sourceFile.getStringLength() : undefined
    )
    return await _setContentInHistory(
      projectId,
      historyId,
      destination,
      blob,
      linkedFileData,
      userId
    )
  },
}

export default {
  promises: LinkedFilesHandler,
  ...callbackifyAll(LinkedFilesHandler, {
    multiResult: { getFileById: ['file', 'path', 'parentFolder'] },
  }),
}
