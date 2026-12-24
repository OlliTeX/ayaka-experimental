import { callbackify } from 'node:util'
import Path from 'node:path'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import OError from '@overleaf/o-error'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { Doc } from '../../models/Doc.mjs'
import { File } from '../../models/File.mjs'
import DocstoreManager from '../Docstore/DocstoreManager.mjs'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import HistoryManager from '../History/HistoryManager.mjs'
import ProjectCreationHandler from './ProjectCreationHandler.mjs'
import ProjectDeleter from './ProjectDeleter.mjs'
import { DeletedProjectReasons } from './DeletedProjectReasons.mjs'
import ProjectEntityMongoUpdateHandler from './ProjectEntityMongoUpdateHandler.mjs'
import ProjectEntityUpdateHandler from './ProjectEntityUpdateHandler.mjs'
import ProjectGetter from './ProjectGetter.mjs'
import ProjectLocator from './ProjectLocator.mjs'
import ProjectOptionsHandler from './ProjectOptionsHandler.mjs'
import { notifyProjectStructureChanged } from './ProjectStructureNotifier.mts'
import SafePath from './SafePath.mjs'
import TpdsProjectFlusher from '../ThirdPartyDataStore/TpdsProjectFlusher.mjs'
import _ from 'lodash'
import TagsHandler from '../Tags/TagsHandler.mjs'
import ClsiCacheManager from '../Compile/ClsiCacheManager.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import ChatApiHandler from '../Chat/ChatApiHandler.mjs'
import { isDocumentMetadata } from '@overleaf/editor-core'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'
import { getLatestSnapshot } from '../History/HistoryOTContentManager.mjs'
import { getRootDocPathname } from '../History/HistoryOTRootDoc.mjs'
import { ProjectCreationSources } from './ProjectCreationSources.mjs'

const TAG_COLOR_RED = '#f04343'
const DEBUG_TAG_NAME = 'Debug'

export default {
  duplicate: callbackify(duplicate),
  promises: {
    duplicate,
  },
}

async function duplicate(
  owner,
  originalProjectId,
  newProjectName,
  tags = [],
  opts = {
    isDebugCopy: false,
    cloneHistory: false,
    cloneRanges: false,
    cloneFromHistory: false,
    workspaceRef: undefined,
    otMigrationStage: undefined,
  }
) {
  await DocumentUpdaterHandler.promises.flushProjectToMongo(originalProjectId)
  const originalProject = await ProjectGetter.promises.getProject(
    originalProjectId,
    {
      compiler: true,
      imageName: true,
      rootFolder: true,
      rootDoc_id: true,
      fromV1TemplateId: true,
      fromV1TemplateVersionId: true,
      overleaf: true,
    }
  )
  const historyOwnedProject = fileTreeIsInHistory(originalProject)
  const newOtMigrationStage = historyOwnedProject
    ? originalProject.overleaf.history.otMigrationStage
    : opts.otMigrationStage
  const copyIntoHistory = newOtMigrationStage != null
  const { rootDocPath, originalEntries, originalFileEntries } =
    historyOwnedProject
      ? await _getSnapshotEntries(originalProject)
      : await _getMongoEntries(originalProject)

  await Modules.promises.hooks.fire('preDuplicateProject', {
    owner,
    originalProjectId,
    newProjectName,
    tags,
    originalProject,
    originalFileEntries,
  })

  // fields set on the new project document by ProjectCreationHandler
  const attributes = {}
  if (opts.workspaceRef) {
    // create the copy directly in the chosen workspace
    attributes.workspace_ref = opts.workspaceRef
  }
  if (opts.isDebugCopy) {
    attributes.isDebugCopyOf = originalProjectId
    // - Create new tag on owner._id if it doesn't already exist
    const debugTag = await TagsHandler.promises.createTag(
      owner._id,
      DEBUG_TAG_NAME,
      TAG_COLOR_RED,
      { truncate: true }
    )
    tags.push(debugTag)
  }
  // Pass template ID as analytics segmentation if duplicating project from a template
  const segmentation = _.pick(originalProject, [
    'fromV1TemplateId',
    'fromV1TemplateVersionId',
  ])
  segmentation.duplicatedFromProject = originalProjectId
  segmentation.source = opts.source ?? ProjectCreationSources.DUPLICATE

  // count the number of tags before and after, for analytics
  segmentation['original-tags'] =
    await TagsHandler.promises.countTagsForProject(
      owner._id,
      originalProject._id
    )
  segmentation['updated-tags'] = tags.length
  attributes.segmentation = segmentation

  attributes.segmentation = segmentation

  // remove any leading or trailing spaces
  newProjectName = newProjectName.trim()

  if (
    opts.cloneHistory &&
    typeof originalProject.overleaf?.history?.id === 'number'
  ) {
    // Obtain an old history id. We want to store the data in the same DB.
    const newHistoryId = parseInt(
      await HistoryManager.promises.initializeProject(),
      10
    )
    attributes.overleaf = { history: { id: newHistoryId } }
  }

  // Now create the new project, cleaning it up on failure if necessary
  const newProject = await ProjectCreationHandler.promises.createBlankProject(
    owner._id,
    newProjectName,
    attributes,
    copyIntoHistory ? { otMigrationStage: newOtMigrationStage } : {}
  )

  let prepareClsiCacheInBackground = Promise.resolve()
  if (originalProject.imageName === newProject.imageName) {
    // Populate the clsi-cache unless the TeXLive release has changed.
    prepareClsiCacheInBackground = ClsiCacheManager.prepareClsiCache(
      newProject._id,
      owner._id,
      { sourceProjectId: originalProjectId }
    ).catch(err => {
      logger.warn(
        { err, originalProjectId, projectId: newProject._id },
        'failed to prepare clsi-cache for cloned project'
      )
    })
  }

  try {
    await ProjectOptionsHandler.promises.setCompiler(
      newProject._id,
      originalProject.compiler
    )
    if (copyIntoHistory) {
      // With cloneHistory, the clone stays empty until the caller's separate
      // clone-history request (admin panel) copies the history into it.
      if (!opts.cloneHistory) {
        if (!historyOwnedProject) {
          // The source's edits only reach history-v1 once project-history has them.
          await HistoryManager.promises.flushProject(originalProjectId)
        }
        await HistoryManager.promises.cloneLatest(
          originalProject.overleaf.history.id,
          newProject.overleaf.history.id.toString(),
          opts.cloneRanges,
          owner._id.toString(),
          rootDocPath?.replace(/^\//, '')
        )
      }
    } else {
      let docEntries, fileEntries
      // cloneHistory clones the entire multi-chunk history verbatim, a strict
      // superset of the shallow single-snapshot clone cloneFromHistory does;
      // running the latter too would write a chunk under the wrong project id
      // (the target's real history id isn't known yet when cloneHistory
      // reserves a fresh one) and leave the real history uninitialized.
      if (opts.cloneFromHistory && !opts.cloneHistory) {
        ;({ docEntries, fileEntries } = await _copyFromHistorySnapshot(
          originalProject,
          newProject,
          opts.cloneRanges,
          owner._id
        ))
      } else {
        ;[docEntries, fileEntries] = await Promise.all([
          _copyDocs(
            originalEntries.docEntries,
            originalProject,
            newProject,
            opts.cloneRanges
          ),
          _copyFiles(
            originalEntries.fileEntries,
            originalProject,
            newProject,
            opts.cloneHistory
          ),
        ])
      }

      const projectVersion =
        await ProjectEntityMongoUpdateHandler.promises.createNewFolderStructure(
          newProject._id,
          docEntries,
          fileEntries
        )
      // Silently ignore the rootDoc in case it's not valid per the new limits.
      // Ignore the new limits in case we are creating a debug copoy.
      if (
        rootDocPath &&
        (ProjectEntityUpdateHandler.isPathValidForRootDoc(rootDocPath) ||
          opts.isDebugCopy)
      ) {
        await _setRootDoc(newProject._id, rootDocPath)
      }
      if (!opts.cloneHistory && !opts.cloneFromHistory) {
        // For cloneHistory, the history is cloned in bulk separately.
        // For cloneFromHistory, cloneProjectShallow already wrote the target's
        // history chunk directly; notifying document-updater here would make it
        // record the same structural changes into history a second time.
        await _notifyStructureChanged(newProject, owner._id, {
          newFiles: fileEntries,
          newDocs: docEntries,
          newProject: { version: projectVersion },
        })
      }
    }
    await TpdsProjectFlusher.promises.flushProjectToTpds(newProject._id)

    if (tags?.length > 0) {
      await TagsHandler.promises.addProjectToTags(
        owner._id,
        tags.map(tag => tag.id),
        newProject._id
      )
    }
    if (opts.cloneRanges) {
      await ChatApiHandler.promises.cloneCommentThreads(
        originalProject._id.toString(),
        newProject._id.toString()
      )
    }
  } catch (err) {
    // Clean up broken clone on error.
    // Make sure we delete the new failed project, not the original one!
    await ProjectDeleter.promises.deleteProject(newProject._id, {
      deletedReason: DeletedProjectReasons.CLONE_FAILURE,
    })
    throw OError.tag(err, 'error cloning project, broken clone deleted', {
      originalProjectId,
      newProjectName,
      newProjectId: newProject._id,
    })
  }

  try {
    await prepareClsiCacheInBackground
  } catch { /* empty */}

  return newProject
}

function _applyMetadata(file, metadata) {
  if (!metadata) return file

  if (metadata.provider) {
    file.linkedFileData = metadata
  }
  if (metadata.importedAt) {
    file.created = new Date(metadata.importedAt)
  }
  return file
}

async function _copyFromHistorySnapshot(
  fromProject,
  toProject,
  cloneRanges,
  userId
) {
  const fromProjectHistoryId = fromProject.overleaf?.history?.id
  const toProjectId = toProject._id.toString()

  await HistoryManager.promises.flushProject(fromProject._id.toString())

  const { docEntries: rawDocs, fileEntries: rawFiles } =
    await HistoryManager.promises.cloneLatest(
      fromProjectHistoryId,
      toProjectId,
      cloneRanges,
      userId.toString()
    )

  const docEntries = []
  await promiseMapWithLimit(5, rawDocs, async entry => {
    const docEntry = {
      doc: new Doc({ name: entry.name }),
      path: entry.path,
      docLines: entry.docLines,
      ranges: entry.ranges,
    }
    await DocstoreManager.promises.updateDoc(
      toProjectId,
      docEntry.doc._id.toString(),
      docEntry.docLines,
      0,
      docEntry.ranges || {}
    )
    docEntries.push(docEntry)
  })

  const fileEntries = rawFiles.map(entry => {
    const file = new File({ name: entry.file.name, hash: entry.file.hash })
    return {
      file: _applyMetadata(file, entry.file.metadata),
      path: entry.path,
    }
  })

  return { fileEntries, docEntries }
}

async function _getMongoEntries(project) {
  const { path } = await ProjectLocator.promises.findRootDoc({ project })
  const originalEntries = _getFolderEntries(project.rootFolder[0])
  return {
    rootDocPath: path?.fileSystem,
    originalEntries,
    originalFileEntries: originalEntries.fileEntries,
  }
}

async function _getSnapshotEntries(project) {
  const { snapshot } = await getLatestSnapshot(project.overleaf.history.id)
  const pathname = await getRootDocPathname(project, snapshot)
  const fileEntries = []
  for (const path of snapshot.getFilePathnames()) {
    const file = snapshot.getFile(path)
    if (file.isEditable() && isDocumentMetadata(file.getMetadata())) continue
    fileEntries.push({ file: { hash: file.getHash() }, path: `/${path}` })
  }
  return {
    rootDocPath: pathname && `/${pathname}`,
    originalFileEntries: fileEntries,
  }
}

function _getFolderEntries(folder, folderPath = '/') {
  const docEntries = []
  const fileEntries = []
  const docs = folder.docs || []
  const files = folder.fileRefs || []
  const subfolders = folder.folders || []

  for (const doc of docs) {
    if (doc == null || doc._id == null) {
      continue
    }
    const path = Path.join(folderPath, doc.name)
    docEntries.push({ doc, path })
  }

  for (const file of files) {
    if (file == null || file._id == null) {
      continue
    }
    const path = Path.join(folderPath, file.name)
    fileEntries.push({ file, path })
  }

  for (const subfolder of subfolders) {
    if (subfolder == null || subfolder._id == null) {
      continue
    }
    const subfolderPath = Path.join(folderPath, subfolder.name)
    const subfolderEntries = _getFolderEntries(subfolder, subfolderPath)
    for (const docEntry of subfolderEntries.docEntries) {
      docEntries.push(docEntry)
    }
    for (const fileEntry of subfolderEntries.fileEntries) {
      fileEntries.push(fileEntry)
    }
  }
  return { docEntries, fileEntries }
}

async function _copyDocs(
  sourceEntries,
  sourceProject,
  targetProject,
  cloneRanges
) {
  const docsById = await _getDocContentForProject(
    sourceProject._id,
    cloneRanges
  )
  const targetEntries = []
  for (const sourceEntry of sourceEntries) {
    const sourceDoc = sourceEntry.doc
    const path = sourceEntry.path
    const doc = new Doc({ name: sourceDoc.name })
    const { lines, ranges } = docsById.get(sourceDoc._id.toString())
    await DocstoreManager.promises.updateDoc(
      targetProject._id.toString(),
      doc._id.toString(),
      lines,
      0,
      ranges || {}
    )
    targetEntries.push({ doc, path, docLines: lines.join('\n') })
  }
  return targetEntries
}

async function _getDocContentForProject(projectId, cloneRanges) {
  let docs
  if (cloneRanges) {
    docs = await DocstoreManager.promises.getAllDocsWithRanges(projectId)
  } else {
    docs = await DocstoreManager.promises.getAllDocs(projectId)
  }
  return new Map(docs.map(doc => [doc._id, doc]))
}

async function _copyFiles(
  sourceEntries,
  sourceProject,
  targetProject,
  cloneHistory
) {
  const sourceHistoryId = sourceProject.overleaf?.history?.id
  const targetHistoryId = targetProject.overleaf?.history?.id
  if (!sourceHistoryId) {
    throw new OError('missing history id', { sourceProject })
  }
  if (!targetHistoryId) {
    throw new OError('missing history id', { targetProject })
  }

  const targetEntries = await promiseMapWithLimit(
    5,
    sourceEntries,
    async sourceEntry => {
      const sourceFile = sourceEntry.file
      const path = sourceEntry.path
      const file = new File({
        name: SafePath.clean(sourceFile.name),
        hash: sourceFile.hash,
      })
      if (sourceFile.linkedFileData != null) {
        file.linkedFileData = sourceFile.linkedFileData
        file.created = sourceFile.created
      }
      if (cloneHistory) {
        // All blobs will be cloned in bulk. Do not clone each individually.
        return { file, path }
      }
      try {
        await HistoryManager.promises.copyBlob(
          sourceHistoryId,
          targetHistoryId,
          file.hash,
          Settings.maxUploadSize
        )
        return { file, path }
      } catch (err) {
        throw OError.tag(err, 'unexpected error copying blob', {
          path: path.replace(/^\//, ''),
          sourceProjectId: sourceProject._id,
          targetProjectId: targetProject._id,
          sourceFile,
          sourceHistoryId,
        })
      }
    }
  )
  return targetEntries
}

async function _setRootDoc(projectId, path) {
  const { element: rootDoc } = await ProjectLocator.promises.findElementByPath({
    project_id: projectId,
    path,
    exactCaseMatch: true,
  })
  await ProjectEntityUpdateHandler.promises.setRootDoc(projectId, rootDoc._id)
}

async function _notifyStructureChanged(project, userId, changes) {
  const projectHistoryId =
    project.overleaf && project.overleaf.history && project.overleaf.history.id
  await notifyProjectStructureChanged(
    project._id.toString(),
    projectHistoryId,
    changes,
    { userId: userId.toString() }
  )
}
