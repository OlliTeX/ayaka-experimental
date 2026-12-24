import ProjectDeleter from '../Project/ProjectDeleter.mjs'
import EditorController from './EditorController.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import ProjectEntityHandler from '../Project/ProjectEntityHandler.mjs'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'
import AuthorizationManager from '../Authorization/AuthorizationManager.mjs'
import ProjectEditorHandler from '../Project/ProjectEditorHandler.mjs'
import Metrics from '@overleaf/metrics'
import CollaboratorsInviteGetter from '../Collaborators/CollaboratorsInviteGetter.mjs'
import PrivilegeLevels from '../Authorization/PrivilegeLevels.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import Errors from '../Errors/Errors.js'
import { expressify } from '@overleaf/promise-utils'
import Settings from '@overleaf/settings'
import CollaboratorsGetter from '../Collaborators/CollaboratorsGetter.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'

const ProjectAccess = CollaboratorsGetter.ProjectAccess

export default {
  joinProject: expressify(joinProject),
  addDoc: expressify(addDoc),
  addFolder: expressify(addFolder),
  renameEntity: expressify(renameEntity),
  moveEntity: expressify(moveEntity),
  deleteDoc: expressify(deleteDoc),
  deleteFile: expressify(deleteFile),
  deleteFolder: expressify(deleteFolder),
  _nameIsAcceptableLength,
}

export const joinProjectSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    // the real-time service sends the sentinel 'anonymous-user' for
    // link-sharing visitors with no account (see real-time's
    // Router.js/WebsocketController.js), otherwise a genuine user id
    userId: zz.objectId().or(z.literal('anonymous-user')),
    anonymousAccessToken: z.string().optional(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const joinProjectFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    userId: z.string(),
    anonymousAccessToken: z.string().optional(),
  }),
})

async function joinProject(req, res, next) {
  const { params, body } = parseReq(req, joinProjectSchema, {
    fallbackSchema: joinProjectFallbackSchema,
  })
  const projectId = params.Project_id
  let userId = body.userId
  if (userId === 'anonymous-user') {
    userId = null
  }
  Metrics.inc('editor.join-project')
  const {
    project,
    privilegeLevel,
    isRestrictedUser,
    isTokenMember,
    isInvitedMember,
    isLinkSharingMember,
    historyId,
    otMigrationStage,
    shouldRecordWorkspaceMember,
  } = await _buildJoinProjectView(projectId, userId, body.anonymousAccessToken)
  if (!project) {
    return res.sendStatus(403)
  }
  // Only show the 'renamed or deleted' message once
  if (project.deletedByExternalDataSource) {
    await ProjectDeleter.promises.unmarkAsDeletedByExternalSource(projectId)
  }

  if (shouldRecordWorkspaceMember) {
    await CollaboratorsGetter.promises.recordWorkspaceMember(projectId, userId)
  }

  if (project.spellCheckLanguage) {
    project.spellCheckLanguage = await chooseSpellCheckLanguage(
      project.spellCheckLanguage
    )
  }

  res.json({
    project,
    privilegeLevel,
    isRestrictedUser,
    isTokenMember,
    isInvitedMember,
    isLinkSharingMember,
    // Beside `project`, not on it: real-time forwards `project` to the browser.
    historyId,
    otMigrationStage,
  })
}

async function _buildJoinProjectView(projectId, userId, token) {
  const project = await ProjectGetter.promises.getProject(projectId)
  if (project == null) {
    throw new Errors.NotFoundError('project not found')
  }
  const projectAccess = await ProjectAccess.fromProject(project)
  const privilegeLevel =
    await AuthorizationManager.promises.getPrivilegeLevelForProjectWithProjectAccess(
      userId,
      projectId,
      token,
      projectAccess
    )
  if (privilegeLevel == null || privilegeLevel === PrivilegeLevels.NONE) {
    return {
      project: null,
      privilegeLevel: null,
      isRestrictedUser: false,
      shouldRecordWorkspaceMember: false,
    }
  }
  const shouldRecordWorkspaceMember =
    projectAccess.shouldRecordWorkspaceMember(userId)
  const isTokenMember = projectAccess.isUserTokenMember(userId)
  const isInvitedMember = projectAccess.isUserInvitedMember(userId)
  const isLinkSharingMember = Boolean(
    projectAccess.getLinkSharingMembership(userId)
  )
  const isRestrictedUser = AuthorizationManager.isRestrictedUser(
    userId,
    privilegeLevel,
    isTokenMember,
    isInvitedMember
  )
  let ownerMember
  let members = []
  let invites = []
  if (isRestrictedUser) {
    ownerMember = await projectAccess.loadOwner()
  } else {
    ;({ ownerMember, members } = await projectAccess.loadOwnerAndMembers())
    invites = await CollaboratorsInviteGetter.promises.getAllInvites(projectId)
  }
  const accessRequestData = {}
  if (
    privilegeLevel === PrivilegeLevels.OWNER ||
    projectAccess.canManageAccess(userId)
  ) {
    accessRequestData.editAccessRequests =
      await projectAccess.loadAccessRequestsView(userId)
  }
  // A group admin or manager gets both: they can request a higher role too.
  if (userId && privilegeLevel !== PrivilegeLevels.OWNER) {
    // Caller's own request only, so safe for restricted (link-share) viewers.
    accessRequestData.myAccessRequest =
      projectAccess.getAccessRequestForUser(userId)
  }
  const fileTreeInHistory = fileTreeIsInHistory(project)
  const [rootDocPath, mainBibliographyDocPath] = fileTreeInHistory
    ? await Promise.all([
        _resolveDocPath(project, project.rootDoc_id),
        _resolveDocPath(project, project.mainBibliographyDoc_id),
      ])
    : []
  const canSeeWorkspace =
    privilegeLevel === PrivilegeLevels.OWNER ||
    projectAccess.hasWorkspaceAccess(userId)
  const workspace = canSeeWorkspace ? projectAccess.getWorkspace() : null
  return {
    project: ProjectEditorHandler.buildProjectModelView(
      project,
      ownerMember,
      members,
      invites,
      isRestrictedUser,
      accessRequestData,
      {
        fileTreeIsInHistory: fileTreeInHistory,
        rootDocPath,
        mainBibliographyDocPath,
        workspace: workspace && {
          ...workspace,
          isAdminOrManager: projectAccess.isWorkspaceManager(userId),
          isAdmin: projectAccess.isWorkspaceAdmin(userId),
          hasLicense: projectAccess.hasWorkspaceLicense(userId),
        },
      }
    ),
    privilegeLevel,
    isTokenMember,
    isInvitedMember,
    isLinkSharingMember,
    isRestrictedUser,
    historyId: project.overleaf?.history?.id,
    otMigrationStage: project.overleaf?.history?.otMigrationStage ?? 0,
    shouldRecordWorkspaceMember,
  }
}

/**
 * The history pathname of the doc the project records by mongo id, resolved
 * from mongo's file tree, which is still the record of the root doc and main
 * bibliography. Undefined when there is no such doc, and the editor then
 * treats it as unset.
 */
async function _resolveDocPath(project, docId) {
  if (!docId) return undefined
  const docPath =
    await ProjectEntityHandler.promises.getDocPathFromProjectByDocId(
      project,
      docId
    )
  // Mongo paths are absolute; a history pathname is relative to the project root.
  return docPath ? docPath.replace(/^\//, '') : undefined
}

function _nameIsAcceptableLength(name) {
  return name != null && name.length < 150 && name.length !== 0
}

const addEntitySchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    // an unacceptable (missing/empty/too-long) name is handled below by
    // _nameIsAcceptableLength, which replies with a bare 400 -- kept
    // optional here so that path (not a validation-error response) still
    // runs for a missing name
    name: z.string().optional(),
    // top-level creation (directly under the project root) omits this
    // field entirely, or sends it as null -- see file-tree-actionable.tsx's
    // getSelectedParentFolderId, which does pass the root folder's own id
    // explicitly for the interactive editor's "new file/folder" UI, but
    // other real callers (e.g. ProjectStructureTests.mjs's
    // createExampleFolder, mirroring third-party API usage) legitimately
    // omit it or send null. ProjectEntityMongoUpdateHandler's
    // _confirmFolder() already treats a missing/null parentFolderId
    // (`== null`) as "use the project's root folder", exactly like
    // ProjectUploadController's analogous folder_id/targetFolderId fields,
    // so this is modeled the same way here rather than requiring every
    // caller to resolve the root folder id up front.
    parent_folder_id: zz.objectId().nullish(),
  }),
})

async function addDoc(req, res, next) {
  const { params, body } = parseReq(req, addEntitySchema, { logOnly: true })
  const projectId = params.Project_id
  const { name } = body
  const parentFolderId = body.parent_folder_id
  const userId = SessionManager.getLoggedInUserId(req.session)

  if (!_nameIsAcceptableLength(name)) {
    return res.sendStatus(400)
  }
  try {
    const doc = await EditorController.promises.addDoc(
      projectId,
      parentFolderId,
      name,
      [],
      'editor',
      userId
    )
    res.json(doc)
  } catch (err) {
    if (err instanceof Errors.TooManyFilesError) {
      res.status(400).json(
        req.i18n.translate('project_has_too_many_files_limit', {
          limit: Settings.maxEntitiesPerProject,
        })
      )
    } else {
      next(err)
    }
  }
}

async function addFolder(req, res, next) {
  const { params, body } = parseReq(req, addEntitySchema, { logOnly: true })
  const projectId = params.Project_id
  const { name } = body
  const parentFolderId = body.parent_folder_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  if (!_nameIsAcceptableLength(name)) {
    return res.sendStatus(400)
  }
  try {
    const doc = await EditorController.promises.addFolder(
      projectId,
      parentFolderId,
      name,
      'editor',
      userId
    )
    res.json(doc)
  } catch (err) {
    if (err instanceof Errors.TooManyFilesError) {
      res.status(400).json(
        req.i18n.translate('project_has_too_many_files_limit', {
          limit: Settings.maxEntitiesPerProject,
        })
      )
    } else if (err.message === 'invalid element name') {
      res.status(400).json(req.i18n.translate('invalid_file_name'))
    } else {
      next(err)
    }
  }
}

const entityActionParamsSchema = z.strictObject({
  Project_id: zz.objectId(),
  entity_id: zz.objectId(),
  entity_type: z.enum(['doc', 'file', 'folder']),
})

const renameEntitySchema = z.object({
  params: entityActionParamsSchema,
  body: z.strictObject({
    name: z.string().optional(),
    source: z.string().optional(),
  }),
})

async function renameEntity(req, res, next) {
  const { params, body } = parseReq(req, renameEntitySchema, {
    logOnly: true,
  })
  const projectId = params.Project_id
  const entityId = params.entity_id
  const entityType = params.entity_type
  const { name, source = 'editor' } = body
  if (!_nameIsAcceptableLength(name)) {
    return res.sendStatus(400)
  }
  const userId = SessionManager.getLoggedInUserId(req.session)
  await EditorController.promises.renameEntity(
    projectId,
    entityId,
    entityType,
    name,
    userId,
    source
  )
  res.sendStatus(204)
}

const moveEntitySchema = z.object({
  params: entityActionParamsSchema,
  body: z.strictObject({
    folder_id: zz.objectId(),
    source: z.string().optional(),
  }),
})

async function moveEntity(req, res, next) {
  const { params, body } = parseReq(req, moveEntitySchema, { logOnly: true })
  const projectId = params.Project_id
  const entityId = params.entity_id
  const entityType = params.entity_type
  const folderId = body.folder_id
  const source = body.source ?? 'editor'
  const userId = SessionManager.getLoggedInUserId(req.session)
  await EditorController.promises.moveEntity(
    projectId,
    entityId,
    folderId,
    entityType,
    userId,
    source
  )
  res.sendStatus(204)
}

const deleteEntitySchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    entity_id: zz.objectId(),
  }),
})

async function deleteDoc(req, res, next) {
  await _deleteEntity(req, res, 'doc')
}

async function deleteFile(req, res, next) {
  await _deleteEntity(req, res, 'file')
}

async function deleteFolder(req, res, next) {
  await _deleteEntity(req, res, 'folder')
}

async function _deleteEntity(req, res, entityType) {
  const { params } = parseReq(req, deleteEntitySchema, { logOnly: true })
  const projectId = params.Project_id
  const entityId = params.entity_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  await EditorController.promises.deleteEntity(
    projectId,
    entityId,
    entityType,
    'editor',
    userId
  )
  res.sendStatus(204)
}

const supportedSpellCheckLanguages = new Set(
  Settings.languages
    // only include spell-check languages that are available in the client
    .filter(language => language.dic !== undefined)
    .map(language => language.code)
)

async function chooseSpellCheckLanguage(spellCheckLanguage) {
  if (supportedSpellCheckLanguages.has(spellCheckLanguage)) {
    return spellCheckLanguage
  }

  // Preserve the value in the database so they can use it again once we add back support.
  // Map some server-only languages to a specific variant, or disable spell checking for currently unsupported spell check languages.
  switch (spellCheckLanguage) {
    case 'en':
      // map "English" to "English (American)"
      return 'en_US'

    case 'no':
      // map "Norwegian" to "Norwegian (Bokmål)"
      return 'nb_NO'

    default:
      // map anything else to "off"
      return ''
  }
}
