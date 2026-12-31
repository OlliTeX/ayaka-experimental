import { callbackify } from 'node:util'
import mongodb from 'mongodb-legacy'
import OError from '@overleaf/o-error'
import { Project } from '../../models/Project.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import logger from '@overleaf/logger'
import ContactManager from '../Contacts/ContactManager.mjs'
import PrivilegeLevels from '../Authorization/PrivilegeLevels.mjs'
import TpdsProjectFlusher from '../ThirdPartyDataStore/TpdsProjectFlusher.mjs'
import CollaboratorsGetter from './CollaboratorsGetter.mjs'
import SubscriptionLocator from '../Subscription/SubscriptionLocator.mjs'
import CollaboratorsInviteHelper from './CollaboratorsInviteHelper.mjs'
import Errors from '../Errors/Errors.js'
import TpdsUpdateSender from '../ThirdPartyDataStore/TpdsUpdateSender.mjs'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import ProjectAuditLogHandler from '../Project/ProjectAuditLogHandler.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'

const { ObjectId } = mongodb

export default {
  userIsTokenMember: callbackify(userIsTokenMember),
  removeUserFromProject: callbackify(removeUserFromProject),
  removeUserFromAllProjects: callbackify(removeUserFromAllProjects),
  addUserIdToProject: callbackify(addUserIdToProject),
  // Kept for the fork's admin user-transfer workflow.
  transferProjects: callbackify(transferProjects),
  promises: {
    userIsTokenMember,
    removeUserFromProject,
    removeUserFromAllProjects,
    addUserIdToProject,
    transferProjects,
    setCollaboratorPrivilegeLevel,
    requestAccess,
    removeAccessRequest,
    grantAccessRequests,
    removeAccessRequests,
    convertTrackChangesToExplicitFormat,
    removeAllLinkSharingAccess,
    removeLinkSharingMembersOutsideSubscription,
  },
}

/**
 * Re-enabling a link does not restore anyone removed here.
 *
 * @param {string | ObjectId} projectId
 * @return {Promise<{linkSharingMemberIds: ObjectId[], tokenMemberIds: ObjectId[]}>}
 *   who was removed, for the caller's audit trail
 */
async function removeAllLinkSharingAccess(projectId) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  const previous = await Project.findOneAndUpdate(
    { _id: projectId },
    {
      $set: {
        linkSharingMember_refs: [],
        linkSharingMemberDowngraded_refs: [],
        tokenAccessReadOnly_refs: [],
        tokenAccessReadAndWrite_refs: [],
      },
    },
    {
      projection: {
        linkSharingMember_refs: 1,
        tokenAccessReadOnly_refs: 1,
        tokenAccessReadAndWrite_refs: 1,
      },
      returnDocument: 'before',
    }
  ).exec()
  if (!previous) {
    throw new Errors.NotFoundError(`no project found with id ${projectId}`)
  }
  return {
    linkSharingMemberIds: previous.linkSharingMember_refs || [],
    tokenMemberIds: (previous.tokenAccessReadOnly_refs || []).concat(
      previous.tokenAccessReadAndWrite_refs || []
    ),
  }
}

/**
 * Removes nobody when the subscription cannot be loaded: an unreadable group is
 * not an empty one.
 *
 * @param {string | ObjectId} projectId
 * @param {string | ObjectId} subscriptionId
 * @return {Promise<ObjectId[]>} the distinct users removed
 */
async function removeLinkSharingMembersOutsideSubscription(
  projectId,
  subscriptionId
) {
  const [project, subscription] = await Promise.all([
    ProjectGetter.promises.getProject(projectId, {
      linkSharingMember_refs: 1,
      tokenAccessReadOnly_refs: 1,
      tokenAccessReadAndWrite_refs: 1,
    }),
    SubscriptionLocator.promises.getSubscription(subscriptionId),
  ])
  if (!project || !subscription) {
    return []
  }
  const groupMemberIds = new Set(
    (subscription.member_ids || []).map(id => id.toString())
  )
  const outside = []
  const seen = new Set()
  for (const userId of [
    ...(project.linkSharingMember_refs || []),
    ...(project.tokenAccessReadOnly_refs || []),
    ...(project.tokenAccessReadAndWrite_refs || []),
  ]) {
    const key = userId.toString()
    if (seen.has(key) || groupMemberIds.has(key)) {
      continue
    }
    seen.add(key)
    outside.push(userId)
  }
  if (outside.length === 0) {
    return []
  }

  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  await Project.updateOne(
    { _id: projectId },
    {
      $pull: {
        linkSharingMember_refs: { $in: outside },
        linkSharingMemberDowngraded_refs: { $in: outside },
        tokenAccessReadOnly_refs: { $in: outside },
        tokenAccessReadAndWrite_refs: { $in: outside },
      },
    }
  ).exec()
  return outside
}

/**
 * @param {string | ObjectId} projectId
 * @param {string | ObjectId} userId
 * @param {{ keepWorkspaceAccess?: boolean }} [options]
 */
async function removeUserFromProject(
  projectId,
  userId,
  { keepWorkspaceAccess = false } = {}
) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  /** @type {Record<string, any>} */
  const pull = {
    collaberator_refs: userId,
    manager_refs: userId,
    readOnly_refs: userId,
    reviewer_refs: userId,
    pendingEditor_refs: userId,
    pendingReviewer_refs: userId,
    editAccessRequests: { userId },
    linkSharingMember_refs: userId,
    linkSharingMemberDowngraded_refs: userId,
    tokenAccessReadOnly_refs: userId,
    tokenAccessReadAndWrite_refs: userId,
  }
  /** @type {Record<string, any>} */
  const update = { $pull: pull }
  if (keepWorkspaceAccess) {
    update.$addToSet = { workspaceMember_refs: userId }
  } else {
    pull.workspaceMember_refs = userId
    pull.archived = userId
    pull.trashed = userId
  }
  try {
    await Project.updateOne({ _id: projectId }, update)
  } catch (err) {
    throw OError.tag(err, 'problem removing user from project collaborators', {
      projectId,
      userId,
    })
  }
}

async function removeUserFromAllProjects(userId) {
  const {
    readAndWrite,
    readOnly,
    tokenReadAndWrite,
    tokenReadOnly,
    workspaceMember,
  } =
    await CollaboratorsGetter.promises.dangerouslyGetAllProjectsUserIsMemberOf(
      userId,
      {
        _id: 1,
      }
    )
  const allProjects = readAndWrite
    .concat(readOnly)
    .concat(tokenReadAndWrite)
    .concat(tokenReadOnly)
    .concat(workspaceMember)
  logger.info(
    {
      userId,
      readAndWriteCount: readAndWrite.length,
      readOnlyCount: readOnly.length,
      tokenReadAndWriteCount: tokenReadAndWrite.length,
      tokenReadOnlyCount: tokenReadOnly.length,
      workspaceMemberCount: workspaceMember.length,
    },
    'removing user from projects'
  )
  for (const project of allProjects) {
    await removeUserFromProject(project._id, userId)
  }
  logger.info(
    {
      userId,
      allProjectsCount: allProjects.length,
    },
    'removed user from all projects'
  )
}

async function addUserIdToProject(
  projectId,
  addingUserId,
  userId,
  privilegeLevel,
  { pendingEditor, pendingReviewer } = {}
) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  const project = await ProjectGetter.promises.getProject(projectId, {
    owner_ref: 1,
    name: 1,
    collaberator_refs: 1,
    readOnly_refs: 1,
    reviewer_refs: 1,
    linkSharingMember_refs: 1,
    track_changes: 1,
  })
  let level
  let namedMembers = project.collaberator_refs || []
  namedMembers = namedMembers.concat(project.reviewer_refs || [])
  namedMembers = namedMembers.concat(project.readOnly_refs || [])
  namedMembers = namedMembers.map(u => u.toString())
  if (namedMembers.includes(userId.toString())) {
    return // User already a named member of the project
  }
  if (privilegeLevel === PrivilegeLevels.READ_AND_WRITE) {
    level = { collaberator_refs: userId }
    logger.debug(
      { privileges: 'readAndWrite', userId, projectId },
      'adding user'
    )
  } else if (privilegeLevel === PrivilegeLevels.READ_ONLY) {
    level = { readOnly_refs: userId }
    if (pendingEditor) {
      level.pendingEditor_refs = userId
    } else if (pendingReviewer) {
      level.pendingReviewer_refs = userId
    }
    logger.debug(
      {
        privileges: 'readOnly',
        userId,
        projectId,
        pendingEditor,
        pendingReviewer,
      },
      'adding user'
    )
  } else if (privilegeLevel === PrivilegeLevels.REVIEW) {
    level = { reviewer_refs: userId }
    logger.debug({ privileges: 'reviewer', userId, projectId }, 'adding user')
  } else {
    throw new Error(`unknown privilegeLevel: ${privilegeLevel}`)
  }

  if (addingUserId) {
    ContactManager.addContact(addingUserId, userId, () => {})
  }

  // A named membership supersedes link-sharing membership.
  const update = {
    $addToSet: level,
    $pull: {
      linkSharingMember_refs: userId,
      linkSharingMemberDowngraded_refs: userId,
    },
  }
  const satisfiedRequestLevels =
    privilegeLevel === PrivilegeLevels.READ_AND_WRITE
      ? [PrivilegeLevels.REVIEW, PrivilegeLevels.READ_AND_WRITE]
      : privilegeLevel === PrivilegeLevels.REVIEW
        ? [PrivilegeLevels.REVIEW]
        : []
  if (satisfiedRequestLevels.length > 0) {
    update.$pull.editAccessRequests = {
      userId,
      privilegeLevel: { $in: satisfiedRequestLevels },
    }
  }

  if (privilegeLevel === PrivilegeLevels.REVIEW) {
    const trackChanges = await convertTrackChangesToExplicitFormat(
      projectId,
      project.track_changes
    )
    trackChanges[userId] = true

    await Project.updateOne(
      { _id: projectId },
      { track_changes: trackChanges, ...update }
    ).exec()

    EditorRealTimeController.emitToRoom(
      projectId,
      'toggle-track-changes',
      trackChanges
    )
  } else {
    await Project.updateOne({ _id: projectId }, update).exec()
  }

  // Ensure there is a dedicated folder for this "new" project.
  await TpdsUpdateSender.promises.createProject({
    projectId,
    projectName: project.name,
    ownerId: project.owner_ref,
    userId,
  })

  // Flush to TPDS in background to add files to collaborator's Dropbox
  TpdsProjectFlusher.promises.flushProjectToTpds(projectId).catch(err => {
    logger.error(
      { err, projectId, userId },
      'error flushing to TPDS after adding collaborator'
    )
  })
}

async function transferProjects(fromUserId, toUserId) {
  // Find all the projects this user is part of so we can flush them to TPDS
  const projects = await Project.find(
    {
      $or: [
        { owner_ref: fromUserId },
        { collaberator_refs: fromUserId },
        { readOnly_refs: fromUserId },
      ],
    },
    { _id: 1 }
  ).exec()
  const projectIds = projects.map(p => p._id)
  logger.debug({ projectIds, fromUserId, toUserId }, 'transferring projects')
  for (const projectId of projectIds) {
    AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  }

  await Project.updateMany(
    { owner_ref: fromUserId },
    { $set: { owner_ref: toUserId } }
  ).exec()

  await Project.updateMany(
    { collaberator_refs: fromUserId },
    {
      $addToSet: { collaberator_refs: toUserId },
    }
  ).exec()
  await Project.updateMany(
    { collaberator_refs: fromUserId },
    {
      $pull: { collaberator_refs: fromUserId },
    }
  ).exec()

  await Project.updateMany(
    { readOnly_refs: fromUserId },
    {
      $addToSet: { readOnly_refs: toUserId },
    }
  ).exec()
  await Project.updateMany(
    { readOnly_refs: fromUserId },
    {
      $pull: { readOnly_refs: fromUserId },
    }
  ).exec()

  await Project.updateMany(
    { pendingEditor_refs: fromUserId },
    {
      $addToSet: { pendingEditor_refs: toUserId },
    }
  ).exec()
  await Project.updateMany(
    { pendingEditor_refs: fromUserId },
    {
      $pull: { pendingEditor_refs: fromUserId },
    }
  ).exec()

  await Project.updateMany(
    { pendingReviewer_refs: fromUserId },
    {
      $addToSet: { pendingReviewer_refs: toUserId },
    }
  ).exec()
  await Project.updateMany(
    { pendingReviewer_refs: fromUserId },
    {
      $pull: { pendingReviewer_refs: fromUserId },
    }
  ).exec()

  // Edit access requests are ephemeral signals; drop them on the source user
  // rather than migrating them to the destination user.
  await Project.updateMany(
    { 'editAccessRequests.userId': fromUserId },
    {
      $pull: { editAccessRequests: { userId: fromUserId } },
    }
  ).exec()

  // Flush in background, no need to block on this
  _flushProjects(projectIds).catch(err => {
    logger.err(
      { err, projectIds, fromUserId, toUserId },
      'error flushing tranferred projects to TPDS'
    )
  })
}

async function _flushProjects(projectIds) {
  for (const projectId of projectIds) {
    await TpdsProjectFlusher.promises.flushProjectToTpds(projectId)
  }
}

async function setCollaboratorPrivilegeLevel(
  projectId,
  userId,
  privilegeLevel,
  {
    pendingEditor,
    pendingReviewer,
    requirePendingRequest,
    managingEditor,
  } = {},
  auditInfo = {}
) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  /** @type {Record<string, any>} */
  const query = requirePendingRequest
    ? // Granting a pending request, even if the requester has since lost access
      { _id: projectId, 'editAccessRequests.userId': userId }
    : // Changing the level of someone already on the project, so this can't add a new user
      {
        _id: projectId,
        $or: [
          { collaberator_refs: userId },
          { readOnly_refs: userId },
          { reviewer_refs: userId },
          { linkSharingMember_refs: userId },
          { tokenAccessReadOnly_refs: userId },
          { tokenAccessReadAndWrite_refs: userId },
          { workspaceMember_refs: userId },
        ],
      }
  let update

  switch (privilegeLevel) {
    case PrivilegeLevels.READ_AND_WRITE: {
      update = {
        $pull: {
          readOnly_refs: userId,
          pendingEditor_refs: userId,
          reviewer_refs: userId,
          pendingReviewer_refs: userId,
          editAccessRequests: { userId },
          linkSharingMember_refs: userId,
          tokenAccessReadOnly_refs: userId,
          tokenAccessReadAndWrite_refs: userId,
        },
        $addToSet: { collaberator_refs: userId },
      }
      if (managingEditor === true) {
        update.$addToSet.manager_refs = userId
      } else if (managingEditor === false) {
        update.$pull.manager_refs = userId
      }
      break
    }
    case PrivilegeLevels.REVIEW: {
      update = {
        $pull: {
          readOnly_refs: userId,
          pendingEditor_refs: userId,
          collaberator_refs: userId,
          manager_refs: userId,
          pendingReviewer_refs: userId,
          editAccessRequests: {
            userId,
            privilegeLevel: PrivilegeLevels.REVIEW,
          },
          linkSharingMember_refs: userId,
          tokenAccessReadOnly_refs: userId,
          tokenAccessReadAndWrite_refs: userId,
        },
        $addToSet: { reviewer_refs: userId },
      }

      const project = await ProjectGetter.promises.getProject(projectId, {
        track_changes: true,
      })
      const newTrackChangesState = await convertTrackChangesToExplicitFormat(
        projectId,
        project.track_changes
      )
      if (newTrackChangesState[userId] !== true) {
        newTrackChangesState[userId] = true
      }
      if (typeof project.track_changes === 'object') {
        update.$set = { [`track_changes.${userId}`]: true }
      } else {
        update.$set = { track_changes: newTrackChangesState }
      }
      break
    }
    case PrivilegeLevels.READ_ONLY: {
      update = {
        $pull: {
          collaberator_refs: userId,
          manager_refs: userId,
          reviewer_refs: userId,
          // No editAccessRequests pull: read-only satisfies neither level.
          linkSharingMember_refs: userId,
          tokenAccessReadOnly_refs: userId,
          tokenAccessReadAndWrite_refs: userId,
        },
        $addToSet: { readOnly_refs: userId },
      }

      if (pendingEditor) {
        update.$addToSet.pendingEditor_refs = userId
      } else {
        update.$pull.pendingEditor_refs = userId
      }

      if (pendingReviewer) {
        update.$addToSet.pendingReviewer_refs = userId
      } else {
        update.$pull.pendingReviewer_refs = userId
      }

      break
    }
    default: {
      throw new OError(`unknown privilege level: ${privilegeLevel}`)
    }
  }
  if (requirePendingRequest) {
    update.$pull.editAccessRequests = { userId }
  }
  const mongoResponse = await Project.updateOne(query, update).exec()
  if (mongoResponse.matchedCount === 0) {
    if (requirePendingRequest) {
      throw new Errors.NoPendingAccessRequestError(
        'no pending access request for user',
        { projectId, userId }
      )
    }
    throw new Errors.NotFoundError('project or collaborator not found')
  }

  ProjectAuditLogHandler.addEntryInBackground(
    projectId,
    'project-role-changed',
    auditInfo.initiatorId,
    auditInfo.ipAddress,
    {
      userId,
      role:
        managingEditor === true &&
        privilegeLevel === PrivilegeLevels.READ_AND_WRITE
          ? 'Managing editor'
          : CollaboratorsInviteHelper.privilegeLevelToRole(privilegeLevel),
    }
  )

  if (update.$set?.track_changes) {
    EditorRealTimeController.emitToRoom(
      projectId,
      'toggle-track-changes',
      update.$set.track_changes
    )
  }
}

// Authorization is not checked here: the `ensureUserCanReadProject` route
// middleware enforces it, and the controller checks the requested level.
// `isNew` is false for re-submissions, so emails/analytics fire once per request.
// `workspaceId` is set when the project is in a shared workspace.
async function requestAccess(projectId, userId, privilegeLevel) {
  if (
    privilegeLevel !== PrivilegeLevels.READ_AND_WRITE &&
    privilegeLevel !== PrivilegeLevels.REVIEW
  ) {
    throw new OError(`invalid requested privilege level: ${privilegeLevel}`)
  }
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  // Aggregation-pipeline updates are not cast by Mongoose, so normalise the
  // id to an ObjectId ourselves — otherwise a session-string userId would be
  // stored as a string and later `$pull`s (which use ObjectIds) wouldn't
  // match, leaving the request behind after a grant/decline.
  const userIdObjectId = new ObjectId(userId)
  // Rebuild the array in a single atomic pipeline update: drop any existing
  // entry for this user and append the new one. This can't race into a
  // duplicate entry (it's one write) and doubles as the "update in place"
  // path for re-submissions. `returnDocument: 'before'` lets us tell whether
  // the user already had a request, so emails/analytics fire once.
  const before = await Project.findOneAndUpdate(
    { _id: projectId },
    [
      {
        $set: {
          editAccessRequests: {
            $concatArrays: [
              {
                $filter: {
                  input: { $ifNull: ['$editAccessRequests', []] },
                  cond: { $ne: ['$$this.userId', userIdObjectId] },
                },
              },
              [
                {
                  userId: userIdObjectId,
                  privilegeLevel,
                  requestedAt: new Date(),
                },
              ],
            ],
          },
        },
      },
    ],
    {
      projection: { editAccessRequests: 1, workspace_ref: 1 },
      returnDocument: 'before',
    }
  ).exec()
  if (!before) {
    return { isNew: false }
  }
  const isNew = !before.editAccessRequests?.some(
    request => request.userId.toString() === userId.toString()
  )
  return {
    isNew,
    ...(before.workspace_ref && {
      workspaceId: before.workspace_ref.toString(),
    }),
  }
}

async function removeAccessRequest(projectId, userId) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  // Pull the entry and report back the level that was requested (from the
  // pre-image) so the caller can record it / notify the requester.
  const before = await Project.findOneAndUpdate(
    { _id: projectId },
    { $pull: { editAccessRequests: { userId } } },
    { projection: { editAccessRequests: 1 }, returnDocument: 'before' }
  ).exec()
  const removedRequest = before?.editAccessRequests?.find(
    request => request.userId.toString() === userId.toString()
  )
  return {
    removed: Boolean(removedRequest),
    privilegeLevel: removedRequest?.privilegeLevel,
  }
}

// Fields a granted user leaves, whatever level they're granted
const FIELDS_LEFT_ON_GRANT = [
  'pendingEditor_refs',
  'pendingReviewer_refs',
  'linkSharingMember_refs',
  'tokenAccessReadOnly_refs',
  'tokenAccessReadAndWrite_refs',
]

// Pipeline expressions. $filter keeps the array's order, which matters for
// linkSharingMember_refs (enforcement serves link members in join order).
const withoutIds = (field, ids) => ({
  $filter: {
    input: { $ifNull: [`$${field}`, []] },
    cond: { $not: [{ $in: ['$$this', ids] }] },
  },
})
const withIds = (field, removedIds, addedIds) => ({
  $concatArrays: [withoutIds(field, removedIds), addedIds],
})

/**
 * Grants a batch of pending access requests in one atomic update: either every
 * user moves to their level and loses their request, or nothing changes.
 * Mirrors setCollaboratorPrivilegeLevel's moves.
 *
 * @param {string | ObjectId} projectId
 * @param {{ userId: string | ObjectId, privilegeLevel: 'readAndWrite' | 'review' | 'readOnly' }[]} grants
 * @param {{ initiatorId?: string, ipAddress?: string }} [auditInfo]
 * @return {Promise<boolean>} false when nothing was written because a request
 *   was no longer pending
 */
async function grantAccessRequests(projectId, grants, auditInfo = {}) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  const toId = id => new ObjectId(id.toString())
  const allIds = grants.map(grant => toId(grant.userId))
  const editorIds = grants
    .filter(grant => grant.privilegeLevel === PrivilegeLevels.READ_AND_WRITE)
    .map(grant => toId(grant.userId))
  const reviewerIds = grants
    .filter(grant => grant.privilegeLevel === PrivilegeLevels.REVIEW)
    .map(grant => toId(grant.userId))
  const viewerIds = grants
    .filter(grant => grant.privilegeLevel === PrivilegeLevels.READ_ONLY)
    .map(grant => toId(grant.userId))

  const query = {
    _id: projectId,
    'editAccessRequests.userId': { $all: allIds },
  }

  // Every granted user leaves all three role lists and rejoins the one for
  // their level, so a reviewer becoming an editor moves across in the same
  // update
  /** @type {Record<string, any>} */
  const set = {
    collaberator_refs: withIds('collaberator_refs', allIds, editorIds),
    reviewer_refs: withIds('reviewer_refs', allIds, reviewerIds),
    readOnly_refs: withIds('readOnly_refs', allIds, viewerIds),
    editAccessRequests: {
      $filter: {
        input: { $ifNull: ['$editAccessRequests', []] },
        cond: { $not: [{ $in: ['$$this.userId', allIds] }] },
      },
    },
  }
  for (const field of FIELDS_LEFT_ON_GRANT) {
    set[field] = withoutIds(field, allIds)
  }
  if (reviewerIds.length > 0) {
    set.manager_refs = withoutIds('manager_refs', reviewerIds)
    set.track_changes = await _trackChangesWithReviewers(
      projectId,
      reviewerIds,
      editorIds
    )
  }

  const after = await Project.findOneAndUpdate(query, [{ $set: set }], {
    projection: { track_changes: 1 },
    returnDocument: 'after',
  }).exec()
  if (!after) {
    return false
  }

  for (const grant of grants) {
    ProjectAuditLogHandler.addEntryInBackground(
      projectId,
      'project-role-changed',
      auditInfo.initiatorId,
      auditInfo.ipAddress,
      {
        userId: grant.userId.toString(),
        role: CollaboratorsInviteHelper.privilegeLevelToRole(
          grant.privilegeLevel
        ),
      }
    )
  }
  if (reviewerIds.length > 0) {
    EditorRealTimeController.emitToRoom(
      projectId,
      'toggle-track-changes',
      after.track_changes
    )
  }
  return true
}

// Reviewers get track changes switched on for them, as in
// setCollaboratorPrivilegeLevel
async function _trackChangesWithReviewers(projectId, reviewerIds, editorIds) {
  const tracked = ids =>
    Object.fromEntries(ids.map(id => [id.toString(), true]))
  const reviewers = tracked(reviewerIds)
  const project = await ProjectGetter.promises.getProject(projectId, {
    track_changes: true,
  })
  if (typeof project.track_changes === 'object') {
    return {
      $mergeObjects: [
        { $ifNull: ['$track_changes', {}] },
        { $literal: reviewers },
      ],
    }
  }
  const explicit = await convertTrackChangesToExplicitFormat(
    projectId,
    project.track_changes
  )
  // Turning "on for everyone" into a list reads the members from before this
  // write, so the batch's new editors have to be added or they'd be untracked
  const editors = project.track_changes === true ? tracked(editorIds) : {}
  return { $literal: { ...explicit, ...editors, ...reviewers } }
}

/**
 * Removes a batch of pending access requests in one atomic update: all of
 * them, or none if any is no longer pending.
 *
 * @param {string | ObjectId} projectId
 * @param {(string | ObjectId)[]} userIds
 * @return {Promise<{ userId: ObjectId, privilegeLevel: string }[] | null>}
 *   the removed requests, or null when nothing was removed
 */
async function removeAccessRequests(projectId, userIds) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  const ids = userIds.map(id => new ObjectId(id.toString()))
  const before = await Project.findOneAndUpdate(
    { _id: projectId, 'editAccessRequests.userId': { $all: ids } },
    { $pull: { editAccessRequests: { userId: { $in: ids } } } },
    { projection: { editAccessRequests: 1 }, returnDocument: 'before' }
  ).exec()
  if (!before) {
    return null
  }
  return before.editAccessRequests.filter(request =>
    ids.some(id => id.equals(request.userId))
  )
}

async function userIsTokenMember(userId, projectId) {
  if (!userId) {
    return false
  }
  try {
    const project = await Project.findOne(
      {
        _id: projectId,
        $or: [
          { tokenAccessReadOnly_refs: userId },
          { tokenAccessReadAndWrite_refs: userId },
        ],
      },
      {
        _id: 1,
      }
    )
    return project != null
  } catch (err) {
    throw OError.tag(err, 'problem while checking if user is token member', {
      userId,
      projectId,
    })
  }
}

async function convertTrackChangesToExplicitFormat(
  projectId,
  trackChangesState
) {
  if (typeof trackChangesState === 'object') {
    return { ...trackChangesState }
  }

  if (trackChangesState === true) {
    // track changes are enabled for all
    const members =
      await CollaboratorsGetter.promises.getMemberIdsWithPrivilegeLevels(
        projectId
      )

    const newTrackChangesState = {}
    for (const { id, privilegeLevel } of members) {
      if (
        [
          PrivilegeLevels.OWNER,
          PrivilegeLevels.READ_AND_WRITE,
          PrivilegeLevels.REVIEW,
        ].includes(privilegeLevel)
      ) {
        newTrackChangesState[id] = true
      }
    }

    return newTrackChangesState
  }

  return {}
}
