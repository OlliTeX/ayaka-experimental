// @ts-check
import UserGetter from '../User/UserGetter.mjs'

/** @import { ObjectId } from "mongodb-legacy" */
/** @import { PrivilegeLevel } from "../Authorization/types" */

/**
 * @typedef {object} OwnedProject
 * @property {ObjectId} _id
 * @property {string} name
 * @property {ObjectId[]} [trashed]
 * @property {Date} [workspaceTrashed]
 * @property {Array<{ userId: ObjectId, privilegeLevel: PrivilegeLevel, requestedAt: Date }>} [editAccessRequests]
 */

/**
 * @typedef {object} AccessRequestBanner
 * @property {string} projectId
 * @property {string} projectName
 * @property {number} count
 * @property {{ userId: string, email: string, privilegeLevel: PrivilegeLevel }} [request]
 *   only set when there is exactly one request, so the owner can act on it
 *   from the banner
 */

/**
 * One banner per project the user manages access to (owned, or as a managing
 * editor) with pending access requests, newest request first. The caller
 * loads the projects with `editAccessRequests` projected, so the only query
 * here is one batched user lookup, and only when there are requests.
 *
 * Requesters whose accounts no longer exist are left out, as in the share
 * modal. Trashed projects are left out.
 *
 * @param {string} userId the owner or a managing editor
 * @param {OwnedProject[]} ownedProjects
 * @return {Promise<AccessRequestBanner[]>}
 */
async function build(userId, ownedProjects) {
  const projects = ownedProjects.filter(
    project =>
      project.editAccessRequests?.length &&
      !project.workspaceTrashed &&
      !project.trashed?.some(id => id.toString() === userId.toString())
  )
  if (projects.length === 0) {
    return []
  }

  const requesterIds = new Set(
    projects.flatMap(project =>
      (project.editAccessRequests || []).map(r => r.userId.toString())
    )
  )
  const users = new Map()
  for (const user of await UserGetter.promises.getUsers(
    Array.from(requesterIds),
    { _id: 1, email: 1 }
  )) {
    users.set(user._id.toString(), user)
  }

  /** @type {Array<AccessRequestBanner & { newest: number }>} */
  const banners = []
  for (const project of projects) {
    const requests = (project.editAccessRequests || []).filter(r =>
      users.has(r.userId.toString())
    )
    if (requests.length === 0) {
      continue
    }
    /** @type {AccessRequestBanner & { newest: number }} */
    const banner = {
      projectId: project._id.toString(),
      projectName: project.name,
      count: requests.length,
      newest: Math.max(...requests.map(r => new Date(r.requestedAt).getTime())),
    }
    if (requests.length === 1) {
      const [request] = requests
      const user = users.get(request.userId.toString())
      banner.request = {
        userId: request.userId.toString(),
        email: user.email,
        privilegeLevel: request.privilegeLevel,
      }
    }
    banners.push(banner)
  }

  return banners
    .sort((a, b) => b.newest - a.newest)
    .map(({ newest, ...banner }) => banner)
}

export default { build }
