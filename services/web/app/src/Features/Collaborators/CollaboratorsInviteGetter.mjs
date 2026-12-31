import logger from '@overleaf/logger'
import { ProjectInvite } from '../../models/ProjectInvite.mjs'
import PrivilegeLevels from '../Authorization/PrivilegeLevels.mjs'
import CollaboratorsInviteHelper from './CollaboratorsInviteHelper.mjs'

async function getAllInvites(projectId) {
  logger.debug({ projectId }, 'fetching invites for project')
  const invites = await ProjectInvite.find({ projectId })
    .select('_id email privileges')
    .exec()
  logger.debug(
    { projectId, count: invites.length },
    'found invites for project'
  )
  return invites
}

async function getEditInviteCount(projectId) {
  logger.debug({ projectId }, 'counting edit invites for project')
  const count = await ProjectInvite.countDocuments({
    projectId,
    privileges: { $ne: PrivilegeLevels.READ_ONLY },
  }).exec()
  return count
}

async function getInviteByToken(projectId, tokenString) {
  logger.debug({ projectId }, 'fetching invite by token')
  const invite = await ProjectInvite.findOne({
    projectId,
    tokenHmac: CollaboratorsInviteHelper.hashInviteToken(tokenString),
  }).exec()

  if (invite == null) {
    logger.err({ projectId }, 'no invite found')
    return null
  }

  return invite
}

async function getInviteByEmails(projectId, emails) {
  if (emails.length === 0) {
    return null
  }
  return await ProjectInvite.findOne({
    projectId,
    email: { $in: emails },
  }).exec()
}

export default {
  promises: {
    getAllInvites,
    getEditInviteCount,
    getInviteByToken,
    getInviteByEmails,
  },
}
