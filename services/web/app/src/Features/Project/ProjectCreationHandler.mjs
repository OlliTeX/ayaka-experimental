import OError from '@overleaf/o-error'
import metrics from '@overleaf/metrics'
import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import mongodb from 'mongodb-legacy'
import Features from '../../infrastructure/Features.mjs'
import { Project } from '../../models/Project.mjs'
import { Folder } from '../../models/Folder.mjs'
import ProjectEntityUpdateHandler from './ProjectEntityUpdateHandler.mjs'
import ProjectDetailsHandler from './ProjectDetailsHandler.mjs'
import HistoryManager from '../History/HistoryManager.mjs'
import * as HistoryOTContentManager from '../History/HistoryOTContentManager.mjs'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'
import { User } from '../../models/User.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { callbackify } from 'node:util'
import _ from 'lodash'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import TpdsUpdateSender from '../ThirdPartyDataStore/TpdsUpdateSender.mjs'
import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'
import ClsiCacheManager from '../Compile/ClsiCacheManager.mjs'
import crypto from 'node:crypto'
import { ProjectCreationSources } from './ProjectCreationSources.mjs'

/**
 * @import { RawSnapshot } from '@overleaf/editor-core/lib/types'
 */

const { ObjectId } = mongodb

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const templateProjectDir = Features.hasFeature('saas')
  ? 'example-project'
  : 'example-project-sp'

function _workspaceSegmentation(attributes) {
  return attributes?.workspace_ref
    ? { workspaceId: attributes.workspace_ref.toString() }
    : {}
}

/**
 * Every `project-created` event carries a `source`; callers that do not say
 * how the project was created are recorded as `other`.
 */
function _recordProjectCreated(ownerId, segmentation) {
  AnalyticsManager.recordEventForUserInBackground(ownerId, 'project-created', {
    ...segmentation,
    source: segmentation.source ?? ProjectCreationSources.OTHER,
  })
}

async function createBlankProject(
  ownerId,
  projectName,
  attributes = {},
  options
) {
  const project = await _createBlankProject(
    ownerId,
    projectName,
    attributes,
    options
  )
  const segmentation = _.pick(attributes, [
    'fromV1TemplateId',
    'fromV1TemplateVersionId',
  ])
  Object.assign(segmentation, attributes.segmentation)
  segmentation.projectId = project._id
  Object.assign(segmentation, _workspaceSegmentation(attributes))
  _recordProjectCreated(ownerId, segmentation)
  return project
}

/**
 * @param {Object} [options]
 * @param {Object} [options.segmentation] extra properties for the
 *   `project-created` event, such as `source`
 */
async function createProjectFromSnippet(
  ownerId,
  projectName,
  docLines,
  options
) {
  const { segmentation, ...creationOptions } = options ?? {}
  const project = await _createBlankProject(
    ownerId,
    projectName,
    {},
    creationOptions
  )
  _recordProjectCreated(ownerId, {
    ...segmentation,
    projectId: project._id,
  })
  await _createMainDoc(project, ownerId, docLines)
  return project
}

async function createBasicProject(
  ownerId,
  projectName,
  attributes = {},
  options
) {
  const project = await _createBlankProject(
    ownerId,
    projectName,
    attributes,
    options
  )

  const docLines = await _buildTemplate('mainbasic.tex', ownerId, projectName)
  await _createMainDoc(project, ownerId, docLines)

  _recordProjectCreated(ownerId, {
    ...attributes.segmentation,
    projectId: project._id,
    ..._workspaceSegmentation(attributes),
  })

  return project
}

/**
 * @param {RawSnapshot} rawSnapshot
 */
function hashProjectContent(rawSnapshot) {
  const entries = Object.entries(rawSnapshot.files).map(
    ([pathname, file]) => `${pathname}:${file.hash || file.content}`
  )
  entries.sort()
  const hash = crypto.createHash('sha256')
  for (const item of entries) {
    hash.update(item)
  }
  return hash.digest('hex')
}

// One hash per file tree store: a mongo snapshot holds doc content, a history
// snapshot holds blob hashes, so the same project hashes differently in each.
const exampleProjectContentHashes = new Map()

/**
 * @param {string} ownerId
 * @param {any} project
 * @param {{rawSnapshot: RawSnapshot, rootResourcePath: string, historyVersion?: number}} content
 */
async function populateClsiCacheForExampleProject(
  ownerId,
  project,
  { rawSnapshot, rootResourcePath, historyVersion }
) {
  const hash = hashProjectContent(rawSnapshot)
  const store = fileTreeIsInHistory(project) ? 'history' : 'mongo'
  const seen = exampleProjectContentHashes.get(store)
  if (seen && seen !== hash) {
    // We need a stable identifier for example projects. Otherwise we will
    // generate a lot of cruft in clsi-cache/GCS.
    const err = new Error('example project content is not static')
    logger.error({ err }, err.message)
    return
  }
  exampleProjectContentHashes.set(store, hash)

  const templateVersionId = `example-project-${hash}`
  const { _id: projectId, imageName } = project
  const found = await ClsiCacheManager.prepareClsiCache(projectId, ownerId, {
    templateVersionId,
    imageName: imageName && path.basename(imageName),
    historyVersion,
  }).catch(err => {
    logger.error(
      { err, templateVersionId, projectId },
      'failed to prepare clsi-cache from example project'
    )
    return undefined
  })
  if (found === false) {
    ClsiCacheManager.createTemplateClsiCache({
      templateVersionId,
      project,
      rawSnapshot,
      rootResourcePath,
    }).catch(err => {
      logger.error(
        { err, templateVersionId },
        'failed to create example project clsi-cache'
      )
    })
  }
  return projectId
}

async function createExampleProject(
  ownerId,
  projectName,
  attributes = {},
  options
) {
  const project = await _createBlankProject(
    ownerId,
    projectName,
    attributes,
    options
  )

  const content = await _addExampleProjectFiles(ownerId, projectName, project)
  await populateClsiCacheForExampleProject(ownerId, project, content)

  _recordProjectCreated(ownerId, {
    ...attributes.segmentation,
    projectId: project._id,
    ..._workspaceSegmentation(attributes),
  })

  return project
}

/**
 * @return {Promise<{rawSnapshot: RawSnapshot, rootResourcePath: string, historyVersion?: number}>}
 *   the inputs for the template compile, and the history version after the
 *   import if the file tree is in history
 */
async function _addExampleProjectFiles(ownerId, projectName, project) {
  const mainDocLines = await _buildTemplate(
    `${templateProjectDir}/main.tex`,
    ownerId,
    projectName
  )
  if (fileTreeIsInHistory(project)) {
    const bibDocLines = await _buildTemplate(
      `${templateProjectDir}/sample.bib`,
      ownerId,
      projectName
    )
    const frogPath = path.join(
      import.meta.dirname,
      `/../../../templates/project_files/${templateProjectDir}/frog.jpg`
    )
    const { rawSnapshot, rootDocPathname, version } = await _importInitialFiles(
      project,
      ownerId,
      [
        { pathname: 'main.tex', content: mainDocLines.join('\n') },
        { pathname: 'sample.bib', content: bibDocLines.join('\n') },
        { pathname: 'frog.jpg', fsPath: frogPath },
      ]
    )
    return {
      rawSnapshot,
      rootResourcePath: rootDocPathname,
      historyVersion: version,
    }
  }

  const rootDoc = await _createRootDoc(project, ownerId, mainDocLines)

  const bibDocLines = await _buildTemplate(
    `${templateProjectDir}/sample.bib`,
    ownerId,
    projectName
  )
  const bibDoc = await ProjectEntityUpdateHandler.promises.addDoc(
    project._id,
    project.rootFolder[0]._id,
    'sample.bib',
    bibDocLines,
    ownerId
  )

  const frogPath = path.join(
    import.meta.dirname,
    `/../../../templates/project_files/${templateProjectDir}/frog.jpg`
  )
  const { fileRef } = await ProjectEntityUpdateHandler.promises.addFile(
    project._id,
    project.rootFolder[0]._id,
    'frog.jpg',
    frogPath,
    null,
    ownerId
  )
  return ClsiCacheManager.templateCompileInputsFromEntities(project, {
    fileEntries: [{ path: fileRef.name, file: fileRef }],
    docEntries: [
      { path: 'main.tex', doc: rootDoc, docLines: mainDocLines.join('\n') },
      { path: 'sample.bib', doc: bibDoc, docLines: bibDocLines.join('\n') },
    ],
  })
}

async function _createBlankProject(
  ownerId,
  projectName,
  attributes = {},
  { skipCreatingInTPDS = false, otMigrationStage } = {}
) {
  metrics.inc('project-creation')
  const timer = new metrics.Timer('project-creation')
  await ProjectDetailsHandler.promises.validateProjectName(projectName)

  const rootFolder = new Folder({ name: 'rootFolder' })

  attributes.lastUpdatedBy = attributes.owner_ref = new ObjectId(ownerId)
  attributes.name = projectName
  const project = new Project(attributes)

  if (otMigrationStage != null) {
    project.overleaf.history.otMigrationStage = otMigrationStage
  }

  // Initialise the history unless the caller has overridden it in the attributes
  // (to allow scripted creation of projects without full project history)
  if (project.overleaf.history.id == null && !attributes.overleaf) {
    const historyId = await HistoryManager.promises.initializeProject(
      project._id
    )
    if (historyId != null) {
      project.overleaf.history.id = historyId
    }
  }

  if (otMigrationStage != null && project.overleaf.history.id == null) {
    throw new OError('an OT migration stage needs a project history', {
      otMigrationStage,
    })
  }

  // All the projects are initialised with Full Project History. This property
  // is still set for backwards compatibility: Server Pro requires all projects
  // have it set to `true` since SP 4.0
  project.overleaf.history.display = true

  if (Settings.currentImageName) {
    // avoid clobbering any imageName already set in attributes (e.g. importedImageName)
    if (!project.imageName) {
      project.imageName = Settings.currentImageName
    }
  }
  project.rootFolder[0] = rootFolder
  const user = await User.findById(ownerId, {
    'ace.spellCheckLanguage': 1,
    _id: 1,
    ...(await SplitTestHandler.promises.getProjectionForMongoUser(
      'history-ranges-support'
    )),
  })
  project.spellCheckLanguage = user.ace.spellCheckLanguage
  const historyRangesSupportAssignment =
    await SplitTestHandler.promises.getAssignmentForMongoUser(
      user,
      'history-ranges-support'
    )
  if (historyRangesSupportAssignment.variant === 'enabled') {
    project.overleaf.history.rangesSupportEnabled = true
  }

  if (attributes.isDebugCopyOf) {
    project.overleaf.isDebugCopyOf = new ObjectId(attributes.isDebugCopyOf)
  }

  await project.save()
  if (!skipCreatingInTPDS) {
    await TpdsUpdateSender.promises.createProject({
      projectId: project._id,
      projectName,
      ownerId,
      userId: ownerId,
    })
  }
  timer.done()
  return project
}

async function _createMainDoc(project, ownerId, docLines) {
  if (fileTreeIsInHistory(project)) {
    await _importInitialFiles(project, ownerId, [
      { pathname: 'main.tex', content: docLines.join('\n') },
    ])
    return
  }
  await _createRootDoc(project, ownerId, docLines)
}

async function _importInitialFiles(project, ownerId, files) {
  return await HistoryOTContentManager.importFiles({
    projectId: project._id.toString(),
    historyId: project.overleaf.history.id.toString(),
    files,
    userId: ownerId,
    source: 'create-project',
  })
}

async function _createRootDoc(project, ownerId, docLines) {
  try {
    const { doc } = await ProjectEntityUpdateHandler.promises.addDoc(
      project._id,
      project.rootFolder[0]._id,
      'main.tex',
      docLines,
      ownerId
    )
    await ProjectEntityUpdateHandler.promises.setRootDoc(project._id, doc._id)
    // update the rootDoc id on the project in memory
    // used to identify the rootResourcePath when doing an initial compile from history
    project.rootDoc_id = doc._id
    return doc
  } catch (error) {
    throw OError.tag(error, 'error adding root doc when creating project')
  }
}

async function _buildTemplate(templateName, userId, projectName) {
  const user = await User.findById(userId, 'first_name last_name')

  const templatePath = path.join(
    import.meta.dirname,
    `/../../../templates/project_files/${templateName}`
  )
  const template = fs.readFileSync(templatePath)
  const data = {
    project_name: projectName,
    user,
    year: new Date().getUTCFullYear(),
    month: MONTH_NAMES[new Date().getUTCMonth()],
  }
  const output = _.template(template.toString())(data)
  return output.split('\n')
}

export default {
  createBlankProject: callbackify(createBlankProject),
  createProjectFromSnippet: callbackify(createProjectFromSnippet),
  createBasicProject: callbackify(createBasicProject),
  createExampleProject: callbackify(createExampleProject),
  promises: {
    createBlankProject,
    createProjectFromSnippet,
    createBasicProject,
    createExampleProject,
  },
}
