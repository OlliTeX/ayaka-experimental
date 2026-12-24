import ProjectGetter from '../Project/ProjectGetter.mjs'
import UserGetter from '../User/UserGetter.mjs'
import CollaboratorsGetter from './CollaboratorsGetter.mjs'
import CollaboratorsHandler from './CollaboratorsHandler.mjs'
import CollaboratorsInviteController from './CollaboratorsInviteController.mjs'
import CollaboratorsInviteGetter from './CollaboratorsInviteGetter.mjs'
import CollaboratorsInviteHelper from './CollaboratorsInviteHelper.mjs'
import SharingLinkGetter from './SharingLinkGetter.mjs'
import SharingLinkHandler from './SharingLinkHandler.mjs'
import SharingPolicyHelper from './SharingPolicyHelper.mjs'
import logger from '@overleaf/logger'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import AuthenticationController from '../Authentication/AuthenticationController.mjs'
import TokenAccessHandler from '../TokenAccess/TokenAccessHandler.mjs'
import SubscriptionLocator from '../Subscription/SubscriptionLocator.mjs'
import ProjectAuditLogHandler from '../Project/ProjectAuditLogHandler.mjs'
import Errors from '../Errors/Errors.js'
import PrivilegeLevels, {
  isPrivilegeUpgrade,
} from '../Authorization/PrivilegeLevels.mjs'
import { z, zz, parseReq } from '../../infrastructure/Validation.mjs'
import { expressify } from '@overleaf/promise-utils'
import Modules from '../../infrastructure/Modules.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'
import Features from '../../infrastructure/Features.mjs'

function _renderNotValidPage(res, projectId) {
  res.status(404)
  logger.debug(
    { projectId },
    'sharing link not valid, rendering not-valid page'
  )
  res.render('project/invite/not-valid', { title: 'Invalid Invite' })
}

const viewSharingLinkSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

async function viewSharingLink(req, res) {
  const { params } = parseReq(req, viewSharingLinkSchema, { logOnly: true })
  const projectId = params.Project_id

  // ensure the project exists
  const project = await ProjectGetter.promises.getProject(projectId, {
    name: 1,
    owner_ref: 1,
  })
  if (project == null) {
    logger.debug({ projectId }, 'no project found')
    return _renderNotValidPage(res, projectId)
  }

  // cleanup if set for register page
  delete req.session.sharedProjectData

  res.render('project/invite/show', {
    projectId,
    title: 'Project Invite',
  })
}

const acceptSharingLinkSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    token: z.string(),
  }),
})

// Link-sharing members have no named privilege level, so they are looked up
// separately to let them keep following a link the policy no longer allows.
async function _isLinkSharingMember(projectId, userId) {
  const memberIds =
    await CollaboratorsGetter.promises.getLinkSharingMemberIds(projectId)
  return memberIds.some(id => id.toString() === userId.toString())
}

async function acceptSharingLink(req, res) {
  const { params, body } = parseReq(req, acceptSharingLinkSchema, {
    logOnly: true,
  })
  const projectId = params.Project_id
  const currentUser = SessionManager.getSessionUser(req.session)
  logger.debug(
    { projectId, userId: currentUser._id },
    'got request to join via sharing link'
  )

  const sharingLink = await SharingLinkGetter.promises.getSharingLinkByToken(
    projectId,
    body.token
  )
  if (sharingLink == null) {
    throw new Errors.NotFoundError('no matching sharing link found')
  }
  const ownerId =
    await CollaboratorsGetter.promises.getProjectOwnerId(projectId)

  const userEmails = await UserGetter.promises.getUserConfirmedEmails(
    currentUser._id
  )

  const policy = await SharingPolicyHelper.promises.getSharingPolicy(ownerId)

  // A personal invite takes precedence over the sharing link: the user joins
  // as a named collaborator at the invite's privilege, not as a link member.
  // An invite the policy no longer allows is left pending, and the user goes
  // through the link's own checks instead.
  const pendingInvite =
    await CollaboratorsInviteGetter.promises.getInviteByEmails(
      projectId,
      userEmails.map(emailData => emailData.email)
    )
  if (
    pendingInvite &&
    (await SharingPolicyHelper.promises.isInviteeAllowed(
      policy,
      currentUser._id
    ))
  ) {
    return await CollaboratorsInviteController.acceptInviteForUser(req, res, {
      projectId,
      invite: pendingInvite,
      currentUser,
      source: 'sharing-link',
    })
  }

  if (sharingLink.subscriptionId) {
    const projectAccess = await CollaboratorsGetter.promises.getProjectAccess(
      projectId,
      { sharingLink }
    )
    if (!(await projectAccess.sharingLinkPrivilegeForUser(currentUser._id))) {
      throw new Errors.ForbiddenError(
        'user is not part of subscription group required to use sharing link'
      )
    }
  }

  // A link the owner's group policy no longer allows keeps its members but
  // grants nothing new: no new members and no upgrades.
  const linkAllowedByPolicy = SharingPolicyHelper.isSharingLinkAllowed(
    policy,
    sharingLink
  )

  const currentPrivilegeLevel =
    await CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
      currentUser._id,
      projectId
    )
  if (currentPrivilegeLevel !== PrivilegeLevels.NONE) {
    if (
      linkAllowedByPolicy &&
      isPrivilegeUpgrade(currentPrivilegeLevel, sharingLink.privileges)
    ) {
      logger.debug(
        {
          projectId,
          userId: currentUser._id,
          currentPrivilegeLevel,
          linkPrivilegeLevel: sharingLink.privileges,
        },
        'existing member of project can be upgraded'
      )
      await CollaboratorsHandler.promises.setCollaboratorPrivilegeLevel(
        projectId,
        currentUser._id,
        sharingLink.privileges
      )
    }
    return res.redirect(`/project/${projectId}`)
  }

  if (sharingLink.privileges === PrivilegeLevels.NONE) {
    throw new Errors.NotFoundError('sharing link is turned off')
  }

  if (!linkAllowedByPolicy) {
    if (await _isLinkSharingMember(projectId, currentUser._id)) {
      return res.redirect(`/project/${projectId}`)
    }
    throw new Errors.ForbiddenError(
      'sharing link is not allowed by the group sharing policy'
    )
  }

  await ProjectAuditLogHandler.promises.addEntry(
    projectId,
    'accept-invite',
    currentUser._id,
    req.ip,
    { sharingLink: true, privileges: sharingLink.privileges }
  )

  await SharingLinkHandler.promises.addMember(projectId, currentUser._id)

  // The in-app join responds 204 with no redirect, so nothing else re-checks
  // the limit. Invalidate the cache first so enforcement counts the new member.
  if (
    sharingLink.privileges === PrivilegeLevels.READ_AND_WRITE ||
    sharingLink.privileges === PrivilegeLevels.REVIEW
  ) {
    AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
    await Modules.promises.hooks.fire('enforceCollaboratorLimit', projectId)
  }

  await EditorRealTimeController.emitToRoom(
    projectId,
    'project:membership:changed',
    { invites: true, members: true, accessRequests: true }
  )

  let editMode = 'edit'
  if (sharingLink.privileges === PrivilegeLevels.REVIEW) {
    editMode = 'review'
  } else if (sharingLink.privileges === PrivilegeLevels.READ_ONLY) {
    editMode = 'view'
  }
  AnalyticsManager.recordEventForSession(req.session, 'project-joined', {
    projectId,
    ownerId,
    mode: editMode,
    role: sharingLink.privileges,
    source: 'sharing-link',
  })

  if (req.xhr) {
    res.sendStatus(204)
  } else {
    res.redirect(`/project/${projectId}`)
  }
}

const getSharingLinkSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
})

async function getSharingLink(req, res) {
  const { Project_id: projectId } = parseReq(req, getSharingLinkSchema, {
    logOnly: true,
  }).params

  const sharingLink = await SharingLinkGetter.promises.getSharingLink(projectId)
  if (sharingLink === null) {
    res.sendStatus(404)
  } else {
    res.json(await _sharingLinkView(projectId, sharingLink))
  }
}

async function _sharingLinkView(projectId, sharingLink) {
  const [token, downgradedMemberIds] = await Promise.all([
    CollaboratorsInviteHelper.decryptToken(sharingLink.encryptedToken),
    CollaboratorsGetter.promises.getLinkSharingDowngradedMemberIds(projectId),
  ])
  return {
    token,
    privileges: sharingLink.privileges,
    subscriptionId: sharingLink.subscriptionId ?? undefined,
    // Whether any link members are currently held at readOnly by the
    // collaborator limit (surfaces the owner's "view-only" notice).
    downgraded: downgradedMemberIds.length > 0,
  }
}

const updateSharingLinkSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    // We have to use a union here, as Zod enums must be strings,
    // but NONE is defined as boolean false
    privileges: z.union([
      z.literal(PrivilegeLevels.NONE),
      z.enum([
        PrivilegeLevels.READ_ONLY,
        PrivilegeLevels.READ_AND_WRITE,
        PrivilegeLevels.REVIEW,
      ]),
    ]),
    subscriptionId: zz.objectId().optional(),
  }),
})
// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const updateSharingLinkFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    // We have to use a union here, as Zod enums must be strings,
    // but NONE is defined as boolean false
    privileges: z.union([
      z.literal(PrivilegeLevels.NONE),
      z.enum([
        PrivilegeLevels.READ_ONLY,
        PrivilegeLevels.READ_AND_WRITE,
        PrivilegeLevels.REVIEW,
      ]),
    ]),
    subscriptionId: zz.objectId().optional(),
  }),
})

/**
 * The current link when the update keeps its audience and does not raise its
 * privileges, otherwise null. Owners can still make such changes to a link
 * their group policy no longer allows, since they only affect members who
 * already joined.
 */
async function _getLinkBeingRestricted(projectId, privileges, subscriptionId) {
  const current = await SharingLinkGetter.promises.getSharingLink(projectId)
  if (current == null || current.privileges === PrivilegeLevels.NONE) {
    return null
  }
  const isRestricting =
    String(current.subscriptionId ?? '') === String(subscriptionId ?? '') &&
    !isPrivilegeUpgrade(current.privileges, privileges)
  return isRestricting ? current : null
}

async function updateSharingLink(req, res) {
  const { params, body } = parseReq(req, updateSharingLinkSchema, {
    fallbackSchema: updateSharingLinkFallbackSchema,
  })
  const projectId = params.Project_id
  const privileges = body.privileges
  const subscriptionId = body.subscriptionId

  const currentUser = SessionManager.getSessionUser(req.session)

  // Turning the link off stays allowed, so owners can still revoke link
  // members after an admin disables link sharing.
  if (
    !Features.hasFeature('link-sharing') &&
    privileges !== PrivilegeLevels.NONE
  ) {
    return res.sendStatus(403)
  }

  const ownerId =
    await CollaboratorsGetter.promises.getProjectOwnerId(projectId)
  const policy = await SharingPolicyHelper.promises.getSharingPolicy(ownerId)
  let linkBeingRestricted = null
  if (
    !SharingPolicyHelper.isSharingLinkAllowed(policy, {
      privileges,
      subscriptionId,
    })
  ) {
    linkBeingRestricted = await _getLinkBeingRestricted(
      projectId,
      privileges,
      subscriptionId
    )
    if (!linkBeingRestricted) {
      logger.debug(
        { projectId, subscriptionId, userId: currentUser._id },
        'sharing link not allowed by the group sharing policy'
      )
      return res.status(403).json({ errorReason: 'sharing_policy' })
    }
  }

  if (subscriptionId) {
    const canShareWithSubscription =
      await SubscriptionLocator.promises.hasActiveProfessionalGroupSubscription(
        ownerId,
        subscriptionId
      )

    if (!canShareWithSubscription) {
      logger.debug(
        { projectId, subscriptionId, ownerId, userId: currentUser._id },
        'cannot create a group sharing link for a non-professional or non-member subscription'
      )
      return res.status(403).json({ errorReason: 'subscription_not_eligible' })
    }
  }

  // The policy exception was granted for the link as it was read, so the
  // write must not land on one that a concurrent update has since changed.
  const result = await SharingLinkHandler.promises.setSharingLink(
    projectId,
    { privileges, subscriptionId },
    { ifCurrent: linkBeingRestricted }
  )
  if (result == null) {
    logger.debug(
      { projectId, subscriptionId, userId: currentUser._id },
      'sharing link changed while updating it'
    )
    return res.sendStatus(409)
  }
  const { sharingLink, created } = result
  await ProjectAuditLogHandler.promises.addEntry(
    projectId,
    created ? 'sharing-link-created' : 'sharing-link-updated',
    currentUser._id,
    req.ip,
    {
      privileges: sharingLink.privileges,
      subscriptionId: sharingLink.subscriptionId,
    }
  )

  // Turning the link off is the "Only invited people" option in the share modal.
  if (privileges === PrivilegeLevels.NONE) {
    const removed =
      await CollaboratorsHandler.promises.removeAllLinkSharingAccess(projectId)
    if (removed.linkSharingMemberIds.length || removed.tokenMemberIds.length) {
      await ProjectAuditLogHandler.promises.addEntry(
        projectId,
        'link-sharing-access-removed',
        currentUser._id,
        req.ip,
        removed
      )
    }
  } else if (subscriptionId) {
    const removedUserIds =
      await CollaboratorsHandler.promises.removeLinkSharingMembersOutsideSubscription(
        projectId,
        subscriptionId
      )
    if (removedUserIds.length) {
      await ProjectAuditLogHandler.promises.addEntry(
        projectId,
        'link-sharing-members-removed',
        currentUser._id,
        req.ip,
        { removedUserIds, subscriptionId }
      )
    }
  }

  // Invalidate the cache first so enforcement reads the invite just saved.
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  await Modules.promises.hooks.fire('enforceCollaboratorLimit', projectId)

  // Real-time disconnects link-sharing members on this flag so their session
  // re-derives its privilege.
  EditorRealTimeController.emitToRoom(projectId, 'project:membership:changed', {
    linkSharing: true,
  })

  res.json(await _sharingLinkView(projectId, sharingLink))
}

const validateSharingLinkSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    token: z.string(),
  }),
})
// Rollout-temporary fallback (pre-refinement schema from main); delete
// when this route's REQ_VALIDATION_MODE instrumentation is removed.
const validateSharingLinkFallbackSchema = z.object({
  params: z.object({
    Project_id: zz.objectId(),
  }),
  body: z.object({
    token: z.string(),
  }),
})

async function validateSharingLink(req, res) {
  const { params, body } = parseReq(req, validateSharingLinkSchema, {
    fallbackSchema: validateSharingLinkFallbackSchema,
  })
  const projectId = params.Project_id
  const { token } = body

  const sharingLink = await SharingLinkGetter.promises.getSharingLinkByToken(
    projectId,
    token
  )

  const currentUser = SessionManager.getSessionUser(req.session)

  if (sharingLink == null) {
    return res.json({ valid: false })
  }

  const ownerId =
    await CollaboratorsGetter.promises.getProjectOwnerId(projectId)
  const linkAllowedByPolicy = SharingPolicyHelper.isSharingLinkAllowed(
    await SharingPolicyHelper.promises.getSharingPolicy(ownerId),
    sharingLink
  )

  if (!currentUser) {
    // A blocked link still lets existing link members in, so send them
    // through login rather than reporting the link as invalid.
    const admitsAnonymousUsers =
      !sharingLink.subscriptionId &&
      (sharingLink.privileges === PrivilegeLevels.READ_ONLY ||
        (sharingLink.privileges === PrivilegeLevels.READ_AND_WRITE &&
          TokenAccessHandler.ANONYMOUS_READ_AND_WRITE_ENABLED))
    if (linkAllowedByPolicy && admitsAnonymousUsers) {
      TokenAccessHandler.grantSessionTokenAccess(req, projectId, token)
      return res.json({ valid: true, redirect: true })
    }
    // The token lives in the URL fragment, so only the client can hand it
    // back for the post-login redirect.
    AuthenticationController.setRedirectInSession(
      req,
      `/project/${projectId}/share#${token}`
    )
    return res.json({ valid: true, redirect: '/restricted' })
  }

  const currentPrivilegeLevel =
    await CollaboratorsGetter.promises.getMemberIdPrivilegeLevel(
      currentUser._id,
      projectId
    )

  // fetch the project name
  const project = await ProjectGetter.promises.getProject(projectId, {
    name: 1,
  })

  // If the user is already a member, check if they should be redirected to the project page
  // or shown the sharing link page based on whether the link would upgrade their privileges
  if (currentPrivilegeLevel !== PrivilegeLevels.NONE) {
    if (
      // User can't be upgraded any further
      [PrivilegeLevels.OWNER, PrivilegeLevels.READ_AND_WRITE].includes(
        currentPrivilegeLevel
      ) ||
      // Link is either disabled or read-only, so can't be an upgrade
      [PrivilegeLevels.READ_ONLY, PrivilegeLevels.NONE].includes(
        sharingLink.privileges
      ) ||
      // User already has the privileges of the link
      currentPrivilegeLevel === sharingLink.privileges ||
      // The group sharing policy blocks upgrades through this link
      !linkAllowedByPolicy
    ) {
      return res.json({ valid: true, redirect: true })
    } else {
      return res.json({
        valid: true,
        projectName: project.name,
        redirect: false,
      })
    }
  }

  if (sharingLink.privileges === PrivilegeLevels.NONE) {
    return res.json({ valid: false })
  }

  if (!linkAllowedByPolicy) {
    if (await _isLinkSharingMember(projectId, currentUser._id)) {
      return res.json({ valid: true, redirect: true })
    }
    return res.json({ valid: false })
  }

  if (sharingLink.subscriptionId) {
    const projectAccess = await CollaboratorsGetter.promises.getProjectAccess(
      projectId,
      { sharingLink }
    )
    if (!(await projectAccess.sharingLinkPrivilegeForUser(currentUser._id))) {
      logger.debug(
        {
          projectId,
          userId: currentUser._id,
          subscriptionId: sharingLink.subscriptionId,
        },
        'group-scoped sharing link cannot be used'
      )
      return res.json({ valid: false })
    }
  }
  return res.json({ valid: true, projectName: project.name })
}

const SharingLinkController = {
  viewSharingLink: expressify(viewSharingLink),
  acceptSharingLink: expressify(acceptSharingLink),
  getSharingLink: expressify(getSharingLink),
  updateSharingLink: expressify(updateSharingLink),
  validateSharingLink: expressify(validateSharingLink),
}

export default SharingLinkController
