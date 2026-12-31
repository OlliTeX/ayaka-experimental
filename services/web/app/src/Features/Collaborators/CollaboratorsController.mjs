import OError from '@overleaf/o-error'
import HttpErrorHandler from '../../Features/Errors/HttpErrorHandler.mjs'
import mongodb from 'mongodb-legacy'
import CollaboratorsHandler from './CollaboratorsHandler.mjs'
import CollaboratorsGetter from './CollaboratorsGetter.mjs'
import CollaboratorsInviteHandler from './CollaboratorsInviteHandler.mjs'
import OwnershipTransferHandler from './OwnershipTransferHandler.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import TagsHandler from '../Tags/TagsHandler.mjs'
import Errors from '../Errors/Errors.js'
import logger from '@overleaf/logger'
import { expressify } from '@overleaf/promise-utils'
import AdminAuthorizationHelper from '../Helpers/AdminAuthorizationHelper.mjs'
import TokenAccessHandler from '../TokenAccess/TokenAccessHandler.mjs'
import ProjectAuditLogHandler from '../Project/ProjectAuditLogHandler.mjs'
import LimitationsManager from '../Subscription/LimitationsManager.mjs'
import PrivilegeLevels, {
  isPrivilegeUpgrade,
} from '../Authorization/PrivilegeLevels.mjs'
import AuthorizationManager from '../Authorization/AuthorizationManager.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import EmailHandler from '../Email/EmailHandler.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'
import Features from '../../infrastructure/Features.mjs'
import UserGetter from '../User/UserGetter.mjs'
import Modules from '../../infrastructure/Modules.mjs'

const { hasAdminAccess } = AdminAuthorizationHelper
const ObjectId = mongodb.ObjectId

export default {
  removeUserFromProject: expressify(removeUserFromProject),
  removeSelfFromProject: expressify(removeSelfFromProject),
  getAllMembers: expressify(getAllMembers),
  setCollaboratorInfo: expressify(setCollaboratorInfo),
  transferOwnership: expressify(transferOwnership),
  getShareTokens: expressify(getShareTokens),
  getAccessRequests: expressify(getAccessRequests),
  requestAccess: expressify(requestAccess),
  declineAccessRequest: expressify(declineAccessRequest),
  grantAccessRequest: expressify(grantAccessRequest),
  grantAccessRequests: expressify(grantAccessRequests),
  declineAccessRequests: expressify(declineAccessRequests),
}

const removeUserFromProjectSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
})

async function removeUserFromProject(req, res, next) {
  const { params } = parseReq(req, removeUserFromProjectSchema, {
    logOnly: true,
  })
  const projectId = params.Project_id
  const userId = params.user_id
  const sessionUserId = SessionManager.getLoggedInUserId(req.session)

  const projectAccess =
    await CollaboratorsGetter.promises.getProjectAccess(projectId)
  if (projectAccess.isOwner(userId)) {
    return HttpErrorHandler.badRequest(
      req,
      res,
      'the owner cannot be removed from the project'
    )
  }
  if (projectAccess.isWorkspaceOnlyMember(userId)) {
    return HttpErrorHandler.badRequest(
      req,
      res,
      'access granted by a shared workspace cannot be removed per project'
    )
  }

  if (projectAccess.hasWorkspaceAccess(userId)) {
    await CollaboratorsHandler.promises.removeUserFromProject(
      projectId,
      userId,
      { keepWorkspaceAccess: true }
    )
    EditorRealTimeController.emitToRoom(
      projectId,
      'project:collaboratorAccessLevel:changed',
      { userId }
    )
  } else {
    await _removeUserIdFromProject(projectId, userId)
  }
  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    members: true,
  })

  const removedUser = await UserGetter.promises.getUser(
    { _id: userId },
    { email: 1 }
  )

  ProjectAuditLogHandler.addEntryInBackground(
    projectId,
    'remove-collaborator',
    sessionUserId,
    req.ip,
    {
      userId,
      collaboratorEmail: removedUser?.email,
    }
  )

  res.sendStatus(204)
}

const removeSelfFromProjectSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

async function removeSelfFromProject(req, res, next) {
  const { params } = parseReq(req, removeSelfFromProjectSchema, {
    logOnly: true,
  })
  const projectId = params.Project_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  await _removeUserIdFromProject(projectId, userId)
  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    members: true,
  })

  ProjectAuditLogHandler.addEntryInBackground(
    projectId,
    'leave-project',
    userId,
    req.ip
  )

  res.sendStatus(204)
}

const getAllMembersSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

async function getAllMembers(req, res, next) {
  const { params } = parseReq(req, getAllMembersSchema, { logOnly: true })
  const projectId = params.Project_id
  logger.debug({ projectId }, 'getting all active members for project')
  let members
  try {
    members = await CollaboratorsGetter.promises.getAllInvitedMembers(projectId)
  } catch (err) {
    throw OError.tag(err, 'error getting members for project', { projectId })
  }
  res.json({ members })
}

const getAccessRequestsSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

// The pending access requests carry requester identities, so this is gated
// by the router (ensureUserCanManageProjectAccess). A requester's own
// `myAccessRequest` is delivered via the editor bootstrap instead.
async function getAccessRequests(req, res) {
  const { params } = parseReq(req, getAccessRequestsSchema, {
    logOnly: true,
  })
  const projectId = params.Project_id
  const projectAccess =
    await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const editAccessRequests = await projectAccess.loadAccessRequestsView(
    SessionManager.getLoggedInUserId(req.session)
  )
  res.json({ editAccessRequests })
}

const setCollaboratorInfoSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.strictObject({
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_ONLY,
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
    ]),
    managingEditor: z.boolean().optional(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const setCollaboratorInfoFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.object({
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_ONLY,
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
    ]),
    managingEditor: z.boolean().optional(),
  }),
})

async function setCollaboratorInfo(req, res, next) {
  try {
    const { params, body } = parseReq(req, setCollaboratorInfoSchema, {
      fallbackSchema: setCollaboratorInfoFallbackSchema,
    })
    const projectId = params.Project_id
    const userId = ObjectId.createFromHexString(params.user_id).toString()
    const { privilegeLevel, managingEditor } = body
    const sessionUserId = SessionManager.getLoggedInUserId(req.session)

    const projectAccess =
      await CollaboratorsGetter.promises.getProjectAccess(projectId)
    if (
      await _raisesOwnAccess(projectAccess, projectId, sessionUserId, userId, {
        privilegeLevel,
        managingEditor,
      })
    ) {
      return HttpErrorHandler.forbidden(
        req,
        res,
        'cannot raise your own access'
      )
    }
    if (projectAccess.isBelowWorkspacePrivilegeLevel(userId, privilegeLevel)) {
      return HttpErrorHandler.badRequest(
        req,
        res,
        'privilege level is below the level granted by the shared workspace'
      )
    }

    if (managingEditor) {
      if (privilegeLevel !== PrivilegeLevels.READ_AND_WRITE) {
        return HttpErrorHandler.badRequest(
          req,
          res,
          'a managing editor must have editor access'
        )
      }
      if (!projectAccess.getWorkspace()) {
        return HttpErrorHandler.badRequest(
          req,
          res,
          'only projects in a shared workspace have managing editors'
        )
      }
      if (!projectAccess.hasWorkspaceAccess(userId)) {
        return HttpErrorHandler.badRequest(
          req,
          res,
          'only members of the workspace group can be managing editors'
        )
      }
    }

    const allowed =
      await LimitationsManager.promises.canChangeCollaboratorPrivilegeLevel(
        projectId,
        userId,
        privilegeLevel
      )
    if (!allowed) {
      return HttpErrorHandler.forbidden(
        req,
        res,
        'edit collaborator limit reached',
        { errorReason: 'edit_collaborator_limit_reached' }
      )
    }

    const auditInfo = {
      ipAddress: req.ip,
      initiatorId: sessionUserId,
    }
    const onlyManagingEditorChanged =
      privilegeLevel === PrivilegeLevels.READ_AND_WRITE &&
      projectAccess.isUserDirectReadWriteMember(userId)

    await CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
      projectId,
      userId,
      privilegeLevel,
      privilegeLevel === PrivilegeLevels.READ_AND_WRITE
        ? { managingEditor: Boolean(managingEditor) }
        : {},
      auditInfo
    )

    // canChangeCollaboratorPrivilegeLevel ignores link-sharing editors, so the
    // change above is allowed even when they fill the limit; enforcement
    // downgrades the overflow.
    await Modules.promises.hooks.fire('enforceCollaboratorLimit', projectId)

    if (onlyManagingEditorChanged) {
      EditorRealTimeController.emitToRoom(
        projectId,
        'project:membership:changed',
        { members: true, accessRequests: true }
      )
    } else {
      EditorRealTimeController.emitToRoom(
        projectId,
        'project:collaboratorAccessLevel:changed',
        { userId }
      )
      EditorRealTimeController.emitToRoom(
        projectId,
        'project:membership:changed',
        { accessRequests: true }
      )
    }
    res.sendStatus(204)
  } catch (err) {
    if (err instanceof Errors.NotFoundError) {
      HttpErrorHandler.notFound(req, res)
    } else {
      next(err)
    }
  }
}

const transferOwnershipSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    user_id: zz.objectId(),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const transferOwnershipFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    user_id: zz.objectId(),
  }),
})

async function transferOwnership(req, res, next) {
  const sessionUser = SessionManager.getSessionUser(req.session)
  const { params, body } = parseReq(req, transferOwnershipSchema, {
    fallbackSchema: transferOwnershipFallbackSchema,
  })
  const projectId = params.Project_id
  const toUserId = body.user_id

  if (!hasAdminAccess(sessionUser)) {
    const projectAccess =
      await CollaboratorsGetter.promises.getProjectAccess(projectId)
    if (projectAccess.getWorkspaceRef()) {
      return HttpErrorHandler.badRequest(
        req,
        res,
        'ownership of a project in a shared workspace cannot be transferred'
      )
    }
  }

  try {
    await OwnershipTransferHandler.promises.transferOwnership(
      projectId,
      toUserId,
      {
        allowTransferToNonCollaborators: hasAdminAccess(sessionUser),
        sessionUserId: new ObjectId(sessionUser._id),
        ipAddress: req.ip,
      }
    )
    res.sendStatus(204)
  } catch (err) {
    if (err instanceof Errors.ProjectNotFoundError) {
      HttpErrorHandler.notFound(req, res, `project not found: ${projectId}`)
    } else if (err instanceof Errors.UserNotFoundError) {
      HttpErrorHandler.notFound(req, res, `user not found: ${toUserId}`)
    } else if (err instanceof Errors.UserNotCollaboratorError) {
      HttpErrorHandler.forbidden(
        req,
        res,
        `user ${toUserId} should be a collaborator in project ${projectId} prior to ownership transfer`
      )
    } else {
      next(err)
    }
  }
}

const requestAccessSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
    ]),
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const requestAccessFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
    ]),
  }),
})

// Which privilege levels a caller may request, keyed by the level they
// currently hold. Viewers can ask for editor or reviewer; reviewers can only
// ask for editor (the one level above them). Anyone else (owner / editor)
// has nothing to request.
const REQUESTABLE_LEVELS_BY_CURRENT_LEVEL = {
  [PrivilegeLevels.READ_ONLY]: [
    PrivilegeLevels.READ_AND_WRITE,
    PrivilegeLevels.REVIEW,
  ],
  [PrivilegeLevels.REVIEW]: [PrivilegeLevels.READ_AND_WRITE],
}

async function requestAccess(req, res) {
  const { params, body } = parseReq(req, requestAccessSchema, {
    fallbackSchema: requestAccessFallbackSchema,
  })
  const projectId = params.Project_id
  const { privilegeLevel } = body
  const userId = SessionManager.getLoggedInUserId(req.session)
  const currentPrivilegeLevel =
    await AuthorizationManager.promises.getPrivilegeLevelForProject(
      userId,
      projectId
    )
  const requestableLevels =
    REQUESTABLE_LEVELS_BY_CURRENT_LEVEL[currentPrivilegeLevel]
  if (!requestableLevels?.includes(privilegeLevel)) {
    return HttpErrorHandler.forbidden(req, res)
  }
  // TODO(history-ot reviewers): remove with the reviewer block in
  // AuthorizationManager, as reviewers may change nothing where the file tree
  // is in history.
  if (privilegeLevel === PrivilegeLevels.REVIEW) {
    const projectAccess =
      await CollaboratorsGetter.promises.getProjectAccess(projectId)
    if (projectAccess.fileTreeIsInHistory()) {
      return HttpErrorHandler.forbidden(req, res)
    }
  }
  const { isNew, workspaceId } =
    await CollaboratorsHandler.promises.requestAccess(
      projectId,
      userId,
      privilegeLevel
    )
  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    accessRequests: true,
  })
  if (isNew) {
    _notifyOfAccessRequest(projectId, userId, privilegeLevel).catch(err => {
      logger.error(
        { err, projectId, userId, privilegeLevel },
        'failed to notify of access request'
      )
    })
    AnalyticsManager.recordEventForUserInBackground(
      userId,
      'project-access-requested',
      {
        projectId,
        currentPrivilegeLevel,
        privilegeLevel,
        ...(workspaceId && { workspaceId }),
      }
    )
  }
  res.sendStatus(204)
}

// Where the owner acted on the request, for the `project-access-request-actioned`
// event. Older clients don't send it, and only the share modal could act then.
const accessRequestSourceSchema = z
  .enum(['share-modal', 'project-list'])
  .optional()

const declineAccessRequestSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.strictObject({
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const declineAccessRequestFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.object({
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

async function declineAccessRequest(req, res) {
  const { params, body } = parseReq(req, declineAccessRequestSchema, {
    fallbackSchema: declineAccessRequestFallbackSchema,
  })
  await _declineAccessRequests(req, res, params.Project_id, [params.user_id], {
    notify: body.notify === true,
    source: body.source,
  })
}

const grantAccessRequestSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.strictObject({
    // View only takes no collaborator slot, so it can answer a request at
    // the limit
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
      PrivilegeLevels.READ_ONLY,
    ]),
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const grantAccessRequestFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
    user_id: zz.objectId(),
  }),
  body: z.object({
    privilegeLevel: z.enum([
      PrivilegeLevels.READ_AND_WRITE,
      PrivilegeLevels.REVIEW,
      PrivilegeLevels.READ_ONLY,
    ]),
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

async function grantAccessRequest(req, res) {
  const { params, body } = parseReq(req, grantAccessRequestSchema, {
    fallbackSchema: grantAccessRequestFallbackSchema,
  })
  await _grantAccessRequests(
    req,
    res,
    params.Project_id,
    [
      {
        userId: _canonicalUserId(params.user_id),
        privilegeLevel: body.privilegeLevel,
      },
    ],
    { notify: body.notify === true, source: body.source }
  )
}

// Validation accepts an uppercase ObjectId, which Mongo reads as the same
// user. createFromHexString parses the bytes, so toString() is always
// lowercase even with ObjectId.cacheHexString set.
function _canonicalUserId(userId) {
  return ObjectId.createFromHexString(userId).toString()
}

/**
 * Nobody (except site admins) raises their own access through access
 * management: they request a higher role like anyone else.
 *
 * @param {InstanceType<typeof CollaboratorsGetter.ProjectAccess>} projectAccess
 * @param {string} projectId
 * @param {string | import('mongodb-legacy').ObjectId | null | undefined} sessionUserId
 * @param {string} userId
 * @param {{ privilegeLevel: import('../Authorization/types').PrivilegeLevel, managingEditor?: boolean }} change
 * @return {Promise<boolean>}
 */
async function _raisesOwnAccess(
  projectAccess,
  projectId,
  sessionUserId,
  userId,
  { privilegeLevel, managingEditor }
) {
  if (userId !== sessionUserId?.toString()) {
    return false
  }
  const raises =
    (managingEditor && !projectAccess.isManagingEditor(userId)) ||
    isPrivilegeUpgrade(
      projectAccess.privilegeLevelForUser(userId),
      privilegeLevel
    )
  if (!raises) {
    return false
  }
  return !(await AuthorizationManager.promises.canUserAdminProject(
    userId,
    projectId
  ))
}

// Bounds the work (and the emails) one request can trigger
const MAX_BULK_ACCESS_REQUESTS = 50

const bulkGrantAccessRequestsSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    requests: z
      .array(
        z.strictObject({
          userId: zz.objectId().transform(_canonicalUserId),
          privilegeLevel: z.enum([
            PrivilegeLevels.READ_AND_WRITE,
            PrivilegeLevels.REVIEW,
            PrivilegeLevels.READ_ONLY,
          ]),
        })
      )
      .min(1)
      .max(MAX_BULK_ACCESS_REQUESTS)
      .refine(
        requests =>
          new Set(requests.map(request => request.userId)).size ===
          requests.length,
        'each user can only be granted once per batch'
      ),
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

async function grantAccessRequests(req, res) {
  const { params, body } = parseReq(req, bulkGrantAccessRequestsSchema)
  await _grantAccessRequests(req, res, params.Project_id, body.requests, {
    notify: body.notify === true,
    source: body.source,
  })
}

const bulkDeclineAccessRequestsSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    userIds: z.array(zz.objectId()).min(1).max(MAX_BULK_ACCESS_REQUESTS),
    notify: z.boolean().optional(),
    source: accessRequestSourceSchema,
  }),
})

// All or nothing: every request is granted, or none is. 409 lists the
// requests that can't be granted, 403 says how many slots are left when the
// batch doesn't fit.
async function _grantAccessRequests(
  req,
  res,
  projectId,
  requests,
  { notify, source }
) {
  const userIds = requests.map(({ userId }) => userId)
  const sessionUserId = SessionManager.getLoggedInUserId(req.session)

  // Group admins and managers can approve requests without a role on the
  // project, but must not use that to grant themselves one.
  if (userIds.includes(sessionUserId?.toString())) {
    return HttpErrorHandler.forbidden(
      req,
      res,
      'cannot approve your own access request'
    )
  }

  const projectAccess =
    await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const grants = []
  const handledUserIds = []
  const coveredUserIds = []
  for (const { userId, privilegeLevel } of requests) {
    const accessRequest = projectAccess.getAccessRequestForUser(userId)
    if (!accessRequest) {
      handledUserIds.push(userId)
    } else if (
      projectAccess.isCoveredByWorkspacePrivilegeLevel(
        userId,
        accessRequest.privilegeLevel
      )
    ) {
      coveredUserIds.push(userId)
    } else {
      grants.push({
        userId,
        privilegeLevel,
        currentPrivilegeLevel: projectAccess.namedPrivilegeLevelForUser(userId),
      })
    }
  }

  // Raising the workspace default removes the requests it satisfies; this
  // catches any that cleanup missed, e.g. because it failed
  if (coveredUserIds.length > 0) {
    await CollaboratorsHandler.promises.removeAccessRequests(
      projectId,
      coveredUserIds
    )
    EditorRealTimeController.emitToRoom(
      projectId,
      'project:membership:changed',
      { accessRequests: true }
    )
  }
  if (handledUserIds.length > 0 || coveredUserIds.length > 0) {
    return _accessRequestsAlreadyHandled(req, res, [
      ...handledUserIds,
      ...coveredUserIds,
    ])
  }

  if (
    grants.some(grant =>
      projectAccess.isBelowWorkspacePrivilegeLevel(
        grant.userId,
        grant.privilegeLevel
      )
    )
  ) {
    return HttpErrorHandler.badRequest(
      req,
      res,
      'privilege level is below the level granted by the shared workspace'
    )
  }

  // Viewers don't take a slot, and reviewers becoming editors already hold one
  const slotsNeeded = grants.filter(
    grant =>
      grant.privilegeLevel !== PrivilegeLevels.READ_ONLY &&
      grant.currentPrivilegeLevel !== PrivilegeLevels.READ_AND_WRITE &&
      grant.currentPrivilegeLevel !== PrivilegeLevels.REVIEW
  ).length
  if (slotsNeeded > 0) {
    const slotsLeft =
      await LimitationsManager.promises.getEditCollaboratorSlotsLeft(projectId)
    if (slotsNeeded > slotsLeft) {
      return HttpErrorHandler.forbidden(
        req,
        res,
        'edit collaborator limit reached',
        {
          errorReason: 'edit_collaborator_limit_reached',
          slotsLeft: Math.max(0, slotsLeft),
        }
      )
    }
  }

  const granted = await CollaboratorsHandler.promises.grantAccessRequests(
    projectId,
    grants,
    { initiatorId: sessionUserId, ipAddress: req.ip }
  )
  if (!granted) {
    // A request was handled elsewhere between the checks and the write
    const latestAccess =
      await CollaboratorsGetter.promises.getProjectAccess(projectId)
    return _accessRequestsAlreadyHandled(
      req,
      res,
      userIds.filter(userId => !latestAccess.getAccessRequestForUser(userId))
    )
  }

  await _afterAccessRequestsGranted(projectId, grants, {
    sessionUserId,
    notify,
    source,
  })
  res.sendStatus(204)
}

function _accessRequestsAlreadyHandled(req, res, userIds) {
  return HttpErrorHandler.conflict(req, res, 'access request already handled', {
    errorReason: 'access_request_already_handled',
    userIds,
  })
}

// Runs once the grant is committed, so a failure here is logged rather than
// turned into an error response for a grant that did happen
async function _afterAccessRequestsGranted(
  projectId,
  grants,
  { sessionUserId, notify, source }
) {
  try {
    // Granted users take named-collaborator slots, so re-check the
    // link-sharing overflow
    await Modules.promises.hooks.fire('enforceCollaboratorLimit', projectId)
  } catch (err) {
    logger.error(
      { err, projectId },
      'failed to enforce collaborator limit after granting access requests'
    )
  }

  for (const { userId, privilegeLevel } of grants) {
    // As for a single grant: the requester is now a named collaborator, so
    // any pending email invite they still have is cleared
    try {
      const requesterEmails =
        await UserGetter.promises.getUserConfirmedEmails(userId)
      await CollaboratorsInviteHandler.promises.revokeInviteForUser(
        projectId,
        requesterEmails
      )
    } catch (err) {
      logger.error(
        { err, projectId, userId },
        'failed to revoke pending invite after granting access request'
      )
    }
    EditorRealTimeController.emitToRoom(
      projectId,
      'project:collaboratorAccessLevel:changed',
      { userId }
    )
    AnalyticsManager.recordEventForUserInBackground(
      sessionUserId,
      'project-access-request-actioned',
      {
        projectId,
        privilegeLevel,
        decision: 'accept',
        source: source ?? 'share-modal',
      }
    )
    if (notify) {
      _notifyRequesterOfOutcome(
        projectId,
        userId,
        'granted',
        privilegeLevel
      ).catch(err => {
        logger.error(
          { err, projectId, userId, privilegeLevel },
          'failed to notify requester of granted access request'
        )
      })
    }
  }

  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    members: true,
    invites: true,
    accessRequests: true,
  })
}

async function declineAccessRequests(req, res) {
  const { params, body } = parseReq(req, bulkDeclineAccessRequestsSchema)
  await _declineAccessRequests(
    req,
    res,
    params.Project_id,
    [...new Set(body.userIds)],
    { notify: body.notify === true, source: body.source }
  )
}

// All or nothing: every request is declined, or none is and 409 lists the
// ones that are no longer pending
async function _declineAccessRequests(
  req,
  res,
  projectId,
  userIds,
  { notify, source }
) {
  const sessionUserId = SessionManager.getLoggedInUserId(req.session)

  const removed = await CollaboratorsHandler.promises.removeAccessRequests(
    projectId,
    userIds
  )
  if (!removed) {
    const projectAccess =
      await CollaboratorsGetter.promises.getProjectAccess(projectId)
    return _accessRequestsAlreadyHandled(
      req,
      res,
      userIds.filter(userId => !projectAccess.getAccessRequestForUser(userId))
    )
  }

  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    accessRequests: true,
  })
  for (const { userId, privilegeLevel } of removed) {
    AnalyticsManager.recordEventForUserInBackground(
      sessionUserId,
      'project-access-request-actioned',
      {
        projectId,
        privilegeLevel,
        decision: 'deny',
        source: source ?? 'share-modal',
      }
    )
    if (notify) {
      _notifyRequesterOfOutcome(
        projectId,
        userId,
        'declined',
        privilegeLevel
      ).catch(err => {
        logger.error(
          { err, projectId, userId },
          'failed to notify requester of declined access request'
        )
      })
    }
  }
  res.sendStatus(204)
}

async function _notifyRequesterOfOutcome(
  projectId,
  requesterId,
  outcome,
  privilegeLevel
) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    _id: 1,
    name: 1,
  })
  if (!project) return
  const requester = await UserGetter.promises.getUser(requesterId, {
    email: 1,
    first_name: 1,
    last_name: 1,
  })
  if (!requester?.email) return
  const template =
    outcome === 'granted' ? 'accessRequestGranted' : 'accessRequestDeclined'
  await EmailHandler.promises.sendEmail(template, {
    to: requester.email,
    project,
    requester,
    privilegeLevel,
  })
}

async function _notifyOfAccessRequest(projectId, requesterId, privilegeLevel) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    _id: 1,
    name: 1,
  })
  if (!project) return
  const projectAccess =
    await CollaboratorsGetter.promises.getProjectAccess(projectId)
  const recipientIds = projectAccess.accessRequestRecipientIds()
  const users = await UserGetter.promises.getUsers(
    [...recipientIds, requesterId],
    {
      email: 1,
      first_name: 1,
      last_name: 1,
    }
  )
  const usersById = new Map(users.map(user => [user._id.toString(), user]))
  const requester = usersById.get(requesterId.toString())
  if (!requester) return
  await Promise.all(
    recipientIds
      .map(id => usersById.get(id))
      .filter(recipient => recipient?.email)
      .map(recipient =>
        EmailHandler.promises.sendEmail('accessRequest', {
          to: recipient.email,
          project,
          requester,
          privilegeLevel,
        })
      )
  )
}

async function _removeUserIdFromProject(projectId, userId) {
  await CollaboratorsHandler.promises.removeUserFromProject(projectId, userId)
  EditorRealTimeController.emitToRoom(
    projectId,
    'userRemovedFromProject',
    userId
  )
  await TagsHandler.promises.removeProjectFromAllTags(userId, projectId)
}

const getShareTokensSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

async function getShareTokens(req, res) {
  const { params } = parseReq(req, getShareTokensSchema, { logOnly: true })
  const projectId = params.Project_id
  const userId = SessionManager.getLoggedInUserId(req.session)

  if (!Features.hasFeature('link-sharing')) {
    return res.sendStatus(403) // return Forbidden if link sharing is not enabled
  }

  let tokens
  if (userId) {
    tokens = await CollaboratorsGetter.promises.getPublicShareTokens(
      new ObjectId(userId),
      new ObjectId(projectId)
    )
  } else {
    // anonymous access, the token is already available in the session
    const readOnly = TokenAccessHandler.getRequestToken(req, projectId)
    tokens = { readOnly }
  }
  if (!tokens) {
    return res.sendStatus(403)
  }

  if (tokens.readOnly || tokens.readAndWrite) {
    logger.info(
      {
        projectId,
        userId: userId || 'anonymous',
        ip: req.ip,
        tokens: Object.keys(tokens),
      },
      'project tokens accessed'
    )
  }

  if (tokens.readOnly) {
    tokens.readOnlyHashPrefix = TokenAccessHandler.createTokenHashPrefix(
      tokens.readOnly
    )
  }

  if (tokens.readAndWrite) {
    tokens.readAndWriteHashPrefix = TokenAccessHandler.createTokenHashPrefix(
      tokens.readAndWrite
    )
  }

  res.json(tokens)
}
