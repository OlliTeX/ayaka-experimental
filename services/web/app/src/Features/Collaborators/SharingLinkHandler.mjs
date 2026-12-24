import logger from '@overleaf/logger'
import { Project } from '../../models/Project.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'
import SharingLinkGetter from './SharingLinkGetter.mjs'
import CollaboratorsInviteHelper from './CollaboratorsInviteHelper.mjs'

/** @typedef {import('./SharingLinkGetter.mjs').SharingLink} SharingLink */

/**
 * Creates the project's sharing link, or changes what the existing one
 * grants. The token never changes once created.
 *
 * With `ifCurrent`, the link is only changed while it still grants what
 * `ifCurrent` does, and null is returned when it no longer does.
 *
 * @param {any} projectId
 * @param {{ privileges: string | false, subscriptionId?: any }} grant
 * @param {{ ifCurrent?: SharingLink | null }} [options]
 * @return {Promise<{ sharingLink: SharingLink, created: boolean } | null>}
 */
async function setSharingLink(
  projectId,
  { privileges, subscriptionId },
  { ifCurrent } = {}
) {
  subscriptionId = subscriptionId ?? null
  if (ifCurrent) {
    const { matchedCount } = await Project.updateOne(
      {
        _id: projectId,
        'sharingLink.privileges': ifCurrent.privileges,
        'sharingLink.subscriptionId': ifCurrent.subscriptionId ?? null,
      },
      {
        $set: {
          'sharingLink.privileges': privileges,
          'sharingLink.subscriptionId': subscriptionId,
        },
      }
    ).exec()
    if (matchedCount === 0) {
      return null
    }
    return {
      sharingLink: { ...ifCurrent, privileges, subscriptionId },
      created: false,
    }
  }
  let existing = await SharingLinkGetter.promises.getSharingLink(projectId)
  let created = false
  if (!existing) {
    const token = CollaboratorsInviteHelper.generateToken()
    const fresh = {
      encryptedToken: await CollaboratorsInviteHelper.encryptToken(token),
      tokenHmac: CollaboratorsInviteHelper.hashInviteToken(token),
      privileges,
      subscriptionId,
    }
    const { matchedCount } = await Project.updateOne(
      { _id: projectId, sharingLink: { $exists: false } },
      { $set: { sharingLink: fresh } }
    ).exec()
    if (matchedCount > 0) {
      existing = fresh
      created = true
    } else {
      existing = await SharingLinkGetter.promises.getSharingLink(projectId)
    }
  }
  if (!created) {
    await Project.updateOne(
      { _id: projectId },
      {
        $set: {
          'sharingLink.privileges': privileges,
          'sharingLink.subscriptionId': subscriptionId,
        },
      }
    ).exec()
  }
  const sharingLink = { ...existing, privileges, subscriptionId }
  return { sharingLink, created }
}

/**
 * Adds the user as a link member. Their privilege is derived from the
 * sharing link on each access, so none is recorded on the project. Named
 * members and existing link members are left as they are. Link members are
 * not synced to Dropbox: TPDS only serves the owner and invited members.
 *
 * @param {any} projectId
 * @param {any} userId
 */
async function addMember(projectId, userId) {
  AsyncLocalStorage.removeItem(`projectAccess:${projectId}`)
  const project = await ProjectGetter.promises.getProject(projectId, {
    collaberator_refs: 1,
    readOnly_refs: 1,
    reviewer_refs: 1,
    linkSharingMember_refs: 1,
  })
  const memberIds = [
    ...(project.collaberator_refs || []),
    ...(project.reviewer_refs || []),
    ...(project.readOnly_refs || []),
    ...(project.linkSharingMember_refs || []),
  ].map(id => id.toString())
  if (memberIds.includes(userId.toString())) {
    return
  }
  logger.debug({ userId, projectId }, 'adding link-sharing member')
  await Project.updateOne(
    { _id: projectId },
    { $addToSet: { linkSharingMember_refs: userId } }
  ).exec()
}

export default {
  promises: {
    setSharingLink,
    addMember,
  },
}
