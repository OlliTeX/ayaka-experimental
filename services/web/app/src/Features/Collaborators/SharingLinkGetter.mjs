import ProjectGetter from '../Project/ProjectGetter.mjs'
import Errors from '../Errors/Errors.js'
import CollaboratorsInviteHelper from './CollaboratorsInviteHelper.mjs'

/**
 * @typedef {Object} SharingLink
 * @property {string} encryptedToken
 * @property {string} tokenHmac
 * @property {string | false} privileges
 * @property {any} subscriptionId
 */

/**
 * The project's sharing link, or null when it has none.
 *
 * @param {any} projectId
 * @return {Promise<SharingLink | null>}
 */
async function getSharingLink(projectId) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    sharingLink: 1,
  })
  if (!project) {
    throw new Errors.NotFoundError(`no project found with id ${projectId}`)
  }
  return await getSharingLinkForProject(project)
}

/**
 * Reads the link off a project fetched with `sharingLink` in its projection.
 *
 * @param {any} project
 * @return {Promise<SharingLink | null>}
 */
async function getSharingLinkForProject(project) {
  return project.sharingLink ? _toPlain(project.sharingLink) : null
}

/**
 * Sharing links for projects fetched with `sharingLink` in their projection,
 * keyed by project id string.
 *
 * @param {any[]} projects
 * @return {Promise<Map<string, SharingLink>>}
 */
async function getSharingLinksForProjects(projects) {
  const byProjectId = new Map()
  for (const project of projects) {
    if (project.sharingLink) {
      byProjectId.set(project._id.toString(), _toPlain(project.sharingLink))
    }
  }
  return byProjectId
}

/**
 * The project's sharing link when the token is its token, otherwise null.
 *
 * @param {any} projectId
 * @param {string} token
 * @return {Promise<SharingLink | null>}
 */
async function getSharingLinkByToken(projectId, token) {
  const sharingLink = await getSharingLink(projectId)
  if (
    !sharingLink ||
    sharingLink.tokenHmac !== CollaboratorsInviteHelper.hashInviteToken(token)
  ) {
    return null
  }
  return sharingLink
}

function _toPlain(sharingLink) {
  const plain =
    typeof sharingLink.toObject === 'function'
      ? sharingLink.toObject()
      : sharingLink
  return { ...plain, subscriptionId: plain.subscriptionId ?? null }
}

export default {
  promises: {
    getSharingLink,
    getSharingLinkForProject,
    getSharingLinksForProjects,
    getSharingLinkByToken,
  },
}
