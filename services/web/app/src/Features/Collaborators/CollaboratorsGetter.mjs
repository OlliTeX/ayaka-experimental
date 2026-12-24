// @ts-check
import { callbackify } from 'node:util'

import pLimit from 'p-limit'
import mongodb from 'mongodb-legacy'
import OError from '@overleaf/o-error'
import { Project } from '../../models/Project.mjs'
import UserGetter from '../User/UserGetter.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import PublicAccessLevels from '../Authorization/PublicAccessLevels.mjs'
import Errors from '../Errors/Errors.js'
import ProjectEditorHandler from '../Project/ProjectEditorHandler.mjs'
import SharingLinkGetter from './SharingLinkGetter.mjs'
import SubscriptionLocator from '../Subscription/SubscriptionLocator.mjs'
import Sources from '../Authorization/Sources.mjs'
import PrivilegeLevels, {
  isPrivilegeUpgrade,
} from '../Authorization/PrivilegeLevels.mjs'
import AsyncLocalStorage from '../../infrastructure/AsyncLocalStorage.mjs'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import Metrics from '@overleaf/metrics'

const { ObjectId } = mongodb

/** @import {ObjectId} from "mongodb-legacy" */

/** @import { PrivilegeLevel, Source, PublicAccessLevel } from "../Authorization/types" */

// Mirrors the `privilegeLevel` enum of the workspace schema. A workspace can
// never grant `owner`.
/** @type {PrivilegeLevel[]} */
const WORKSPACE_PRIVILEGE_LEVELS = [
  PrivilegeLevels.READ_ONLY,
  PrivilegeLevels.REVIEW,
  PrivilegeLevels.READ_AND_WRITE,
]

/**
 * @typedef WorkspaceAccess
 * @property {PrivilegeLevel} privilegeLevel
 * @property {string | null} name
 * @property {string} subscriptionId
 * @property {string[]} memberIds
 * @property {string[]} [managerIds] the group admin and managers
 * @property {string | null} [adminId] the group admin
 * @property {string[]} [licensedIds] the group members holding a license
 */

/**
 * The workspace a project belongs to, as shown to its collaborators.
 * `privilegeLevel` is the level every current member of its group holds on the
 * project: the higher of the workspace's default and the project's own level.
 *
 * @typedef ProjectWorkspace
 * @property {ObjectId} _id
 * @property {string | null} name
 * @property {PrivilegeLevel} privilegeLevel
 * @property {PrivilegeLevel} defaultPrivilegeLevel
 */

/**
 * @typedef ProjectMember
 * @property {string} id
 * @property {PrivilegeLevel} privilegeLevel
 * @property {Source} source
 * @property {boolean} [pendingEditor]
 * @property {boolean} [pendingReviewer]
 * @property {boolean} [hasWorkspaceAccess]
 * @property {boolean} [managingEditor]
 */

/**
 * @typedef LoadedProjectMember
 * @property {PrivilegeLevel} privilegeLevel
 * @property {Source} source
 * @property {{_id: ObjectId, email: string, features: any, first_name: string, last_name: string, signUpDate: Date}} user
 * @property {boolean} [pendingEditor]
 * @property {boolean} [pendingReviewer]
 * @property {boolean} [hasWorkspaceAccess]
 * @property {boolean} [managingEditor]
 */

/**
 * @typedef AccessRequest
 * @property {ObjectId} userId
 * @property {PrivilegeLevel} privilegeLevel
 * @property {Date} requestedAt
 */

// Wrapper for determining multiple dimensions of project access.
class ProjectAccess {
  // Projection for the project fields the constructor needs.
  static PROJECTION = {
    owner_ref: 1,
    collaberator_refs: 1,
    readOnly_refs: 1,
    tokenAccessReadOnly_refs: 1,
    tokenAccessReadAndWrite_refs: 1,
    publicAccesLevel: 1,
    pendingEditor_refs: 1,
    reviewer_refs: 1,
    pendingReviewer_refs: 1,
    editAccessRequests: 1,
    linkSharingMember_refs: 1,
    linkSharingMemberDowngraded_refs: 1,
    sharingLink: 1,
    workspace_ref: 1,
    workspaceMember_refs: 1,
    workspacePrivilegeLevel: 1,
    manager_refs: 1,
    overleaf: 1,
  }

  /** @type {ProjectMember[]} */
  #members

  /** @type {PublicAccessLevel} */
  #publicAccessLevel

  /** @type {ObjectId} */
  #ownerId

  /** @type {Record<string, number>} */
  #stats

  /** @type {AccessRequest[]} */
  #accessRequests

  /** @type {ObjectId | undefined} */
  #workspaceRef

  /**
   * Ids of users who joined via the sharing link. Deliberately
   * NOT in #members: their privilege is derived from #sharingLink in the
   * async authorization layer, so they are absent from the named-member list,
   * counts and the share modal.
   * @type {string[]}
   */
  #linkSharingMemberIds

  /**
   * Ids of link-sharing members currently held at readOnly because the project
   * is over its collaborator limit (a subset of #linkSharingMemberIds). The
   * earliest joiners keep the link's edit privilege; this is the overflow.
   * @type {string[]}
   */
  #linkSharingDowngradedMemberIds

  /** Whether the owner may still scope the link to its group. @type {boolean} */
  #ownerMayShareWithGroup

  /** Per-user group membership for a group-scoped link. @type {Map<string, Promise<boolean>>} */
  #userInLinkGroup = new Map()

  /**
   * Ids in `tokenAccessReadOnly_refs` regardless of publicAccessLevel. #members
   * only holds them while the project is `tokenBased`.
   * @type {string[]}
   */
  #readOnlyTokenMemberIds

  /** @type {{ privileges: PrivilegeLevel, subscriptionId: ObjectId|null }|null} */
  #sharingLink

  /**
   * Ids of the current members of the workspace's subscription. This is the
   * population the workspace grants privilege to, whether or not they have ever
   * opened the project.
   * @type {Set<string>}
   */
  #subscriptionMemberIds

  /**
   * Ids already recorded in the project's `workspaceMember_refs`, i.e. the
   * workspace members who have opened the project. Governs dashboard
   * visibility and member listing only, never privilege.
   * @type {Set<string>}
   */
  #recordedWorkspaceMemberIds

  /**
   * The level the workspace grants its group on this project: the higher of
   * the workspace default and the project's own level. `NONE` when the project
   * has no workspace access or the workspace document carries a level outside
   * the schema's enum.
   * @type {PrivilegeLevel}
   */
  #workspacePrivilegeLevel

  /** @type {PrivilegeLevel} */
  #workspaceDefaultPrivilegeLevel

  /** @type {string | null} */
  #workspaceName

  /** @type {boolean} */
  #fileTreeIsInHistory

  /**
   * Ids in the project's `manager_refs`. Holds the role only while they are
   * also a named editor and a member of the workspace's group; see
   * `isManagingEditor`.
   * @type {Set<string>}
   */
  #managingEditorIds

  /**
   * The group admin and managers. They can manage access to every project in
   * the workspace without being listed on it ("silent access").
   * @type {Set<string>}
   */
  #workspaceManagerIds

  /** @type {string | null} */
  #workspaceAdminId

  /** @type {Set<string>} */
  #workspaceLicensedIds

  /**
   * @param {{ owner_ref: ObjectId; collaberator_refs: ObjectId[]; readOnly_refs: ObjectId[]; tokenAccessReadAndWrite_refs: ObjectId[]; tokenAccessReadOnly_refs: ObjectId[]; publicAccesLevel: PublicAccessLevel; pendingEditor_refs: ObjectId[]; reviewer_refs: ObjectId[]; pendingReviewer_refs: ObjectId[]; editAccessRequests?: AccessRequest[]; linkSharingMember_refs?: ObjectId[]; linkSharingMemberDowngraded_refs?: ObjectId[]; workspace_ref?: ObjectId; workspaceMember_refs?: ObjectId[]; workspacePrivilegeLevel?: string; manager_refs?: ObjectId[]; overleaf?: { history?: { otMigrationStage?: number | null } | null } | null; }} project
   * @param {any} [sharingLink] - the project's sharing link, if any (read for `privileges` and `subscriptionId`)
   * @param {{ ownerMayShareWithGroup?: boolean, workspaceAccess?: WorkspaceAccess | null }} [options]
   */
  constructor(
    project,
    sharingLink = null,
    { ownerMayShareWithGroup = true, workspaceAccess = null } = {}
  ) {
    this.#members = _getMemberIdsWithPrivilegeLevelsFromFields(
      project.owner_ref,
      project.collaberator_refs,
      project.readOnly_refs,
      project.tokenAccessReadAndWrite_refs,
      project.tokenAccessReadOnly_refs,
      project.publicAccesLevel,
      project.pendingEditor_refs,
      project.reviewer_refs,
      project.pendingReviewer_refs
    )
    this.#stats = {
      reviewers: (project.reviewer_refs || []).length,
      namedEditors: (project.collaberator_refs || []).length,
      pendingEditors: (project.pendingEditor_refs || []).length,
      tokenEditors: (project.tokenAccessReadAndWrite_refs || []).length,
    }
    this.#publicAccessLevel = project.publicAccesLevel
    this.#ownerId = project.owner_ref
    this.#accessRequests = project.editAccessRequests || []
    this.#linkSharingMemberIds = (project.linkSharingMember_refs || []).map(
      id => id.toString()
    )
    this.#linkSharingDowngradedMemberIds = (
      project.linkSharingMemberDowngraded_refs || []
    ).map(id => id.toString())
    this.#ownerMayShareWithGroup = ownerMayShareWithGroup
    this.#readOnlyTokenMemberIds = (project.tokenAccessReadOnly_refs || []).map(
      id => id.toString()
    )
    this.#sharingLink = sharingLink
      ? {
          privileges: sharingLink.privileges,
          subscriptionId: sharingLink.subscriptionId || null,
        }
      : null
    this.#workspaceRef = project.workspace_ref
    this.#subscriptionMemberIds = new Set(
      (workspaceAccess?.memberIds || []).map(id => id.toString())
    )
    this.#recordedWorkspaceMemberIds = new Set(
      (project.workspaceMember_refs || []).map(id => id.toString())
    )
    this.#workspaceDefaultPrivilegeLevel = _workspacePrivilegeLevel(
      workspaceAccess?.privilegeLevel
    )
    this.#workspacePrivilegeLevel = _effectiveWorkspacePrivilegeLevel(
      this.#workspaceDefaultPrivilegeLevel,
      project.workspacePrivilegeLevel
    )
    this.#workspaceName = workspaceAccess?.name ?? null
    this.#managingEditorIds = new Set(
      (project.manager_refs || []).map(id => id.toString())
    )
    this.#fileTreeIsInHistory = fileTreeIsInHistory(project)
    this.#workspaceManagerIds = new Set(
      (workspaceAccess?.managerIds || []).map(id => id.toString())
    )
    this.#workspaceAdminId = workspaceAccess?.adminId?.toString() ?? null
    this.#workspaceLicensedIds = new Set(
      (workspaceAccess?.licensedIds || []).map(id => id.toString())
    )
    _addWorkspaceMembers(
      this.#members,
      this.#recordedWorkspaceMemberIds,
      this.#subscriptionMemberIds,
      this.#workspacePrivilegeLevel
    )
  }

  /**
   * Builds a ProjectAccess from an already-fetched project, resolving the
   * asynchronous inputs the constructor needs: the sharing link and, for a
   * project in a shared workspace, the access that workspace grants.
   *
   * The sharing link is only resolved for projects with members who depend
   * on it. Pass `sharingLink` to evaluate a link the caller already holds,
   * such as one a user is about to join through.
   *
   * @param {any} project
   * @param {{ sharingLink?: any, workspaceAccess?: WorkspaceAccess | null }} [opts]
   * @return {Promise<ProjectAccess>}
   */
  static async fromProject(
    project,
    { sharingLink = null, workspaceAccess } = {}
  ) {
    let ownerMayShareWithGroup = true
    if (sharingLink || ProjectAccess.needsSharingLink(project)) {
      sharingLink ??=
        await SharingLinkGetter.promises.getSharingLinkForProject(project)
      if (sharingLink?.subscriptionId) {
        ownerMayShareWithGroup =
          await SubscriptionLocator.promises.hasActiveProfessionalGroupSubscription(
            project.owner_ref,
            sharingLink.subscriptionId
          )
      }
    }

    if (workspaceAccess === undefined) {
      workspaceAccess = await _getWorkspaceAccess(project)
    }

    return new ProjectAccess(project, sharingLink, {
      ownerMayShareWithGroup,
      workspaceAccess,
    })
  }

  /**
   * @return {boolean}
   */
  fileTreeIsInHistory() {
    return this.#fileTreeIsInHistory
  }

  /**
   * @return {ObjectId}
   */
  getOwnerId() {
    return this.#ownerId
  }

  /**
   * @return {Record<string, number>}
   */
  getStats() {
    return this.#stats
  }

  /**
   * Everyone who has access other than through a token: the owner, invited
   * members and the workspace members who have opened the project, each at
   * their effective privilege level.
   *
   * @return {Promise<{ownerMember: LoadedProjectMember|undefined, members: LoadedProjectMember[]}>}
   */
  async loadOwnerAndMembers() {
    const all = await _loadMembers(
      this.#withEffectiveLevels(
        this.#members.filter(m => m.source !== Sources.TOKEN)
      )
    )
    return {
      ownerMember: all.find(m => m.privilegeLevel === PrivilegeLevels.OWNER),
      members: all.filter(m => m.privilegeLevel !== PrivilegeLevels.OWNER),
    }
  }

  /**
   * As `loadOwnerAndMembers`, without the owner.
   *
   * @return {Promise<LoadedProjectMember[]>}
   */
  async loadMembers() {
    return _loadMembers(
      this.#withEffectiveLevels(
        this.#members.filter(
          m =>
            m.source !== Sources.TOKEN &&
            m.privilegeLevel !== PrivilegeLevels.OWNER
        )
      )
    )
  }

  /**
   * @return {Promise<LoadedProjectMember|undefined>}
   */
  async loadOwner() {
    const [owner] = await _loadMembers(
      this.#members.filter(m => m.privilegeLevel === PrivilegeLevels.OWNER)
    )
    return owner
  }

  /**
   * Fetch user details for every pending access request so the owner can
   * see who has asked. Mirrors `_loadMembers` so the user lookup is
   * batched.
   *
   * @return {Promise<Array<{user: any, privilegeLevel: PrivilegeLevel, requestedAt: Date}>>}
   */
  async loadAccessRequests() {
    if (this.#accessRequests.length === 0) return []
    const userIds = Array.from(
      new Set(this.#accessRequests.map(r => r.userId.toString()))
    )
    const users = new Map()
    for (const user of await UserGetter.promises.getUsers(userIds, {
      _id: 1,
      email: 1,
      first_name: 1,
      last_name: 1,
    })) {
      users.set(user._id.toString(), user)
    }
    return this.#accessRequests
      .map(request => {
        const user = users.get(request.userId.toString())
        if (!user) return null
        return {
          user,
          privilegeLevel: request.privilegeLevel,
          requestedAt: request.requestedAt,
        }
      })
      .filter(r => r != null)
  }

  /**
   * Owner-facing view of the pending requests: the flattened user details
   * plus each requester's current named privilege level, which is the one that
   * decides whether granting would consume a new collaborator slot. Shared by
   * the editor bootstrap and the access-requests endpoint.
   *
   * Leaves out the viewer's own request: a group admin or manager can manage
   * access but not approve their own request.
   *
   * @param {string | ObjectId | null} viewerId
   * @return {Promise<Array<object>>}
   */
  async loadAccessRequestsView(viewerId) {
    const loaded = await this.loadAccessRequests()
    const viewerIdString = viewerId?.toString()
    return loaded
      .filter(r => r.user._id.toString() !== viewerIdString)
      .map(r => ({
        _id: r.user._id,
        email: r.user.email,
        first_name: r.user.first_name,
        last_name: r.user.last_name,
        privilegeLevel: r.privilegeLevel,
        // Not on the invited list: they reach the project through a link,
        // token or workspace, or have since lost access
        currentPrivilegeLevel:
          this.namedPrivilegeLevelForUser(r.user._id) || 'notInvited',
        hasWorkspaceAccess: this.hasWorkspaceAccess(r.user._id),
        requestedAt: r.requestedAt,
      }))
  }

  /**
   * Look up a single user's pending request, if any. Cheap — no user
   * lookup. Returned to non-owners so they can see whether they have an
   * outstanding request of their own.
   *
   * @param {string | ObjectId} userId
   * @return {{privilegeLevel: PrivilegeLevel, requestedAt: Date} | null}
   */
  getAccessRequestForUser(userId) {
    if (!userId) return null
    const idString = userId.toString()
    for (const request of this.#accessRequests) {
      if (request.userId.toString() === idString) {
        return {
          privilegeLevel: request.privilegeLevel,
          requestedAt: request.requestedAt,
        }
      }
    }
    return null
  }

  /**
   * @return {number}
   */
  accessRequestCount() {
    return this.#accessRequests.length
  }

  /**
   * @return {ProjectMember[]}
   */
  allMembers() {
    return this.#members
  }

  /**
   * @return {PublicAccessLevel}
   */
  publicAccessLevel() {
    return this.#publicAccessLevel
  }

  /**
   * @return {string[]}
   */
  memberIds() {
    return this.#members.map(m => m.id)
  }

  /**
   * The owner and directly invited members, owner first. Excludes token and
   * workspace members.
   *
   * @return {string[]}
   */
  invitedMemberIds() {
    return this.#members
      .filter(m => m.source === Sources.OWNER || m.source === Sources.INVITE)
      .map(m => m.id)
  }

  /**
   * @param {string | ObjectId} userId
   * @return {PrivilegeLevel}
   */
  namedPrivilegeLevelForUser(userId) {
    if (!userId) return PrivilegeLevels.NONE
    const idString = userId.toString()
    for (const member of this.#members) {
      if (member.id === idString && member.source !== Sources.WORKSPACE) {
        return member.privilegeLevel
      }
    }
    return PrivilegeLevels.NONE
  }

  /**
   * Returns the sharing-link membership for a user, or null if they did not
   * join via the sharing link. `privileges` is what the link grants them
   * before the group gate; linkPrivilegeLevelForUser applies that gate.
   *
   * @param {string | ObjectId} userId
   * @return {{ privileges: PrivilegeLevel, subscriptionId: ObjectId|null }|null}
   */
  getLinkSharingMembership(userId) {
    if (!userId) return null
    if (!this.#linkSharingMemberIds.includes(userId.toString())) return null
    const privileges = this.#sharingLink?.privileges
    if (!privileges) {
      return null
    }
    // When this member has been downgraded due to the collaborator limit, cap
    // the derived privilege at readOnly. Link members are first-come-first-served:
    // only the overflow (in join order) is downgraded, so this is checked per
    // member. The owner's intended `privileges` is preserved on the invite and
    // restored to the member when a slot frees up.
    const effectivePrivileges = this.#linkSharingDowngradedMemberIds.includes(
      userId.toString()
    )
      ? PrivilegeLevels.READ_ONLY
      : privileges
    return {
      privileges: effectivePrivileges,
      subscriptionId: this.#sharingLink?.subscriptionId ?? null,
    }
  }

  /**
   * What the project's sharing link would grant this user, or null. Applies
   * the owner's split-test enrollment and, for a group-scoped link, both the
   * owner's and the user's group membership. Ignores whether the user has
   * joined.
   *
   * @param {string | ObjectId} userId
   * @return {Promise<PrivilegeLevel|null>}
   */
  async sharingLinkPrivilegeForUser(userId) {
    const privileges = this.#sharingLink?.privileges
    if (!userId || !privileges) {
      return null
    }
    const subscriptionId = this.#sharingLink?.subscriptionId
    if (!subscriptionId) {
      return privileges
    }
    if (!this.#ownerMayShareWithGroup) {
      return null
    }
    const idString = userId.toString()
    if (!this.#userInLinkGroup.has(idString)) {
      this.#userInLinkGroup.set(
        idString,
        SubscriptionLocator.promises
          .getSubscriptionByMemberIdAndId(userId, subscriptionId)
          .then(Boolean)
      )
    }
    return (await this.#userInLinkGroup.get(idString)) ? privileges : null
  }

  /**
   * The privilege a user holds through the sharing link: a link member gets
   * what the link grants, capped at readOnly while the collaborator limit has
   * them downgraded; a legacy read-only token member on a private project gets
   * readOnly. Anyone else gets NONE.
   *
   * @param {string | ObjectId} userId
   * @return {Promise<PrivilegeLevel>}
   */
  async linkPrivilegeLevelForUser(userId) {
    if (!userId) return PrivilegeLevels.NONE
    const idString = userId.toString()
    const isLinkMember = this.#linkSharingMemberIds.includes(idString)
    const isLegacyViewer =
      this.publicAccessLevel() === PublicAccessLevels.PRIVATE &&
      this.#readOnlyTokenMemberIds.includes(idString)
    if (!isLinkMember && !isLegacyViewer) {
      return PrivilegeLevels.NONE
    }
    const granted = await this.sharingLinkPrivilegeForUser(userId)
    if (!granted) {
      return PrivilegeLevels.NONE
    }
    if (!isLinkMember) {
      return PrivilegeLevels.READ_ONLY
    }
    return this.#linkSharingDowngradedMemberIds.includes(idString)
      ? PrivilegeLevels.READ_ONLY
      : granted
  }

  /**
   * @param {any} project
   * @return {boolean}
   */
  static needsSharingLink(project) {
    return Boolean(
      project.linkSharingMember_refs?.length ||
      (project.tokenAccessReadOnly_refs?.length &&
        project.publicAccesLevel !== PublicAccessLevels.TOKEN_BASED)
    )
  }

  /**
   * Number of link-sharing members that currently hold an *edit* privilege via
   * the sharing link (i.e. the link grants readAndWrite/review). Uses
   * the link's intended privileges, ignoring any active downgrade, so the
   * limit logic can decide whether they should be downgraded. Viewer/off links
   * count as 0.
   * @return {number}
   */
  countLinkSharingEditors() {
    const privileges = this.#sharingLink?.privileges
    const grantsEdit =
      privileges === PrivilegeLevels.READ_AND_WRITE ||
      privileges === PrivilegeLevels.REVIEW
    return grantsEdit ? this.#linkSharingMemberIds.length : 0
  }

  /**
   * The link-sharing members currently held at readOnly because the project is
   * over its collaborator limit (the overflow beyond the available slots). The
   * collaborator-limit enforcement reconciles this against the join-ordered
   * link members.
   * @return {string[]}
   */
  getLinkSharingDowngradedMemberIds() {
    return this.#linkSharingDowngradedMemberIds
  }

  /**
   * The link-sharing members in join order (the order they were added to
   * linkSharingMember_refs). First-come-first-served enforcement keeps the
   * earliest joiners as editors up to the limit.
   * @return {string[]}
   */
  getLinkSharingMemberIds() {
    return this.#linkSharingMemberIds
  }

  /**
   * Whether this specific user is a link-sharing member currently downgraded to
   * viewer because the project is over its collaborator limit.
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserLinkSharingMemberDowngraded(userId) {
    if (!userId) return false
    return this.#linkSharingDowngradedMemberIds.includes(userId.toString())
  }

  /**
   * @param {string | ObjectId} userId
   * @return {PrivilegeLevel}
   */
  privilegeLevelForUser(userId) {
    if (!userId) return PrivilegeLevels.NONE
    return this.#withWorkspaceUpgrade(
      userId.toString(),
      this.namedPrivilegeLevelForUser(userId)
    )
  }

  /**
   * @param {string} idString
   * @param {PrivilegeLevel} privilegeLevel
   * @return {PrivilegeLevel}
   */
  #withWorkspaceUpgrade(idString, privilegeLevel) {
    if (
      this.#hasWorkspaceAccess(idString) &&
      isPrivilegeUpgrade(privilegeLevel, this.#workspacePrivilegeLevel)
    ) {
      return this.#workspacePrivilegeLevel
    }
    return privilegeLevel
  }

  /**
   * @param {string} idString
   * @return {PrivilegeLevel}
   */
  #nonTokenPrivilegeLevelForUser(idString) {
    /** @type {PrivilegeLevel} */
    let privilegeLevel = PrivilegeLevels.NONE
    for (const member of this.#members) {
      if (member.id === idString && member.source !== Sources.TOKEN) {
        privilegeLevel = member.privilegeLevel
        break
      }
    }
    return this.#withWorkspaceUpgrade(idString, privilegeLevel)
  }

  /**
   * @param {string} idString
   * @return {boolean}
   */
  #hasWorkspaceAccess(idString) {
    return (
      Boolean(this.#workspacePrivilegeLevel) &&
      this.#subscriptionMemberIds.has(idString)
    )
  }

  /**
   * @param {string} idString
   * @return {boolean}
   */
  #hasDirectEntry(idString) {
    return this.#members.some(
      m => m.id === idString && m.source !== Sources.WORKSPACE
    )
  }

  /**
   * @param {ProjectMember[]} members
   * @return {ProjectMember[]}
   */
  #withEffectiveLevels(members) {
    return members.map(member => {
      const privilegeLevel = this.privilegeLevelForUser(member.id)
      /** @type {ProjectMember} */
      const record = { ...member, privilegeLevel }
      if (this.#hasWorkspaceAccess(member.id)) {
        record.hasWorkspaceAccess = true
      }
      if (this.isManagingEditor(member.id)) {
        record.managingEditor = true
      }
      if (
        record.pendingEditor &&
        !isPrivilegeUpgrade(privilegeLevel, PrivilegeLevels.READ_AND_WRITE)
      ) {
        delete record.pendingEditor
      }
      if (
        record.pendingReviewer &&
        !isPrivilegeUpgrade(privilegeLevel, PrivilegeLevels.REVIEW)
      ) {
        delete record.pendingReviewer
      }
      return record
    })
  }

  /**
   * @return {ObjectId | undefined}
   */
  getWorkspaceRef() {
    return this.#workspaceRef
  }

  /**
   * @return {ProjectWorkspace | null}
   */
  getWorkspace() {
    if (!this.#workspaceRef || !this.#workspacePrivilegeLevel) {
      return null
    }
    return {
      _id: this.#workspaceRef,
      name: this.#workspaceName,
      privilegeLevel: this.#workspacePrivilegeLevel,
      defaultPrivilegeLevel: this.#workspaceDefaultPrivilegeLevel,
    }
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  hasWorkspaceAccess(userId) {
    if (!userId) return false
    return this.#hasWorkspaceAccess(userId.toString())
  }

  /**
   * @param {string | ObjectId} userId
   * @param {PrivilegeLevel} privilegeLevel
   * @return {boolean}
   */
  isBelowWorkspacePrivilegeLevel(userId, privilegeLevel) {
    if (!this.hasWorkspaceAccess(userId)) {
      return false
    }
    return isPrivilegeUpgrade(privilegeLevel, this.#workspacePrivilegeLevel)
  }

  /**
   * True when the workspace already grants the user at least this level, e.g.
   * an access request the workspace default has since caught up with.
   *
   * @param {string | ObjectId} userId
   * @param {PrivilegeLevel} privilegeLevel
   * @return {boolean}
   */
  isCoveredByWorkspacePrivilegeLevel(userId, privilegeLevel) {
    if (!this.hasWorkspaceAccess(userId)) {
      return false
    }
    return !isPrivilegeUpgrade(this.#workspacePrivilegeLevel, privilegeLevel)
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isWorkspaceOnlyMember(userId) {
    if (!userId) return false
    const idString = userId.toString()
    if (!this.#hasWorkspaceAccess(idString)) return false
    return !this.#hasDirectEntry(idString)
  }

  /**
   * True when the user reaches the project through its workspace and only
   * through its workspace, and that has not been recorded yet.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  shouldRecordWorkspaceMember(userId) {
    if (!userId) return false
    return (
      this.isWorkspaceOnlyMember(userId) &&
      !this.#recordedWorkspaceMemberIds.has(userId.toString())
    )
  }

  /**
   * True when the user is a member of the project's workspace and has joined
   * this project: opened it, been named on it, or created it. A member who
   * has never opened it can see it on the dashboard but has taken no part in
   * it.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  hasJoinedWorkspaceProject(userId) {
    if (!userId) return false
    const idString = userId.toString()
    if (!this.#hasWorkspaceAccess(idString)) return false
    return (
      this.#recordedWorkspaceMemberIds.has(idString) ||
      this.#hasDirectEntry(idString)
    )
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserTokenMember(userId) {
    if (!userId) return false
    for (const member of this.#members) {
      if (member.id === userId.toString() && member.source === Sources.TOKEN) {
        return true
      }
    }
    return false
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserReadWriteTokenMember(userId) {
    if (!userId) return false
    for (const member of this.#members) {
      if (
        member.id === userId.toString() &&
        member.source === Sources.TOKEN &&
        member.privilegeLevel === PrivilegeLevels.READ_AND_WRITE
      ) {
        return true
      }
    }
    return false
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isOwner(userId) {
    if (!userId) return false
    return this.#ownerId.toString() === userId.toString()
  }

  /**
   * The role exists only in a shared workspace, and only for members of its
   * group. The owner always holds it there. Anyone else needs to be in
   * `manager_refs` and a named editor, so someone held at viewer by the
   * collaborator limit gets it back once they are an editor again.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isManagingEditor(userId) {
    if (!userId || !this.#workspaceRef) return false
    const idString = userId.toString()
    if (!this.#hasWorkspaceAccess(idString)) return false
    if (this.isOwner(idString)) return true
    return (
      this.#managingEditorIds.has(idString) &&
      this.isUserDirectReadWriteMember(idString)
    )
  }

  /**
   * A group admin or manager of the project's workspace, while the workspace
   * is entitled.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isWorkspaceManager(userId) {
    if (!userId || !this.#workspaceRef) {
      return false
    }
    const idString = userId.toString()
    return (
      this.#hasWorkspaceAccess(idString) &&
      this.#workspaceManagerIds.has(idString)
    )
  }

  /**
   * The admin of the project's workspace group, while the workspace is
   * entitled. Unlike its managers, the admin can change the group's settings.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isWorkspaceAdmin(userId) {
    if (!userId || !this.#workspaceRef) {
      return false
    }
    const idString = userId.toString()
    return (
      this.#hasWorkspaceAccess(idString) && this.#workspaceAdminId === idString
    )
  }

  /**
   * Holds a license in the project's workspace group, while the workspace is
   * entitled. Group admins and managers need not hold one.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  hasWorkspaceLicense(userId) {
    if (!userId || !this.#workspaceRef) {
      return false
    }
    return this.#workspaceLicensedIds.has(userId.toString())
  }

  /**
   * Can invite and remove collaborators, change their roles and act on access
   * requests. Ownership-only actions are not included.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  canManageAccess(userId) {
    return (
      this.isOwner(userId) ||
      this.isManagingEditor(userId) ||
      this.isWorkspaceManager(userId)
    )
  }

  /**
   * Who is told about access requests: the managing editors, or the owner
   * where nobody holds that role (outside a shared workspace, or once its
   * group is no longer entitled to it).
   * Group admins and managers can act on requests but are not told: their
   * access is silent.
   *
   * @return {string[]}
   */
  accessRequestRecipientIds() {
    const ownerId = this.#ownerId.toString()
    const managingEditorIds = [
      ...new Set([ownerId, ...this.#managingEditorIds]),
    ].filter(id => this.isManagingEditor(id))
    return managingEditorIds.length > 0 ? managingEditorIds : [ownerId]
  }

  /**
   * True for anyone except token members, including every member of the
   * workspace's group, whether or not they have opened the project.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserInvitedMember(userId) {
    if (!userId) return false
    const idString = userId.toString()
    if (this.#hasWorkspaceAccess(idString)) return true
    return this.#members.some(
      m => m.id === idString && m.source !== Sources.TOKEN
    )
  }

  /**
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserNamedMember(userId) {
    if (!userId) return false
    const idString = userId.toString()
    return this.#members.some(
      m =>
        m.id === idString &&
        (m.source === Sources.OWNER || m.source === Sources.INVITE)
    )
  }

  /**
   * As `isUserInvitedMember`, limited to those who can edit.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserInvitedReadWriteMember(userId) {
    if (!userId) return false
    return (
      this.#nonTokenPrivilegeLevelForUser(userId.toString()) ===
      PrivilegeLevels.READ_AND_WRITE
    )
  }

  /**
   * True only for a direct editor invite; ignores workspace access.
   *
   * @param {string | ObjectId} userId
   * @return {boolean}
   */
  isUserDirectReadWriteMember(userId) {
    if (!userId) return false
    const idString = userId.toString()
    return this.#members.some(
      m =>
        m.id === idString &&
        m.source === Sources.INVITE &&
        m.privilegeLevel === PrivilegeLevels.READ_AND_WRITE
    )
  }

  /**
   * Counts invited members with editor or reviewer roles
   * @return {number}
   */
  countInvitedEditCollaborators() {
    return this.#members.filter(
      m =>
        m.source === Sources.INVITE &&
        (m.privilegeLevel === PrivilegeLevels.READ_AND_WRITE ||
          m.privilegeLevel === PrivilegeLevels.REVIEW)
    ).length
  }

  /**
   * Counts invited members that are readonly pending editors or pending reviewers
   * @return {number}
   */
  countInvitedPendingEditors() {
    return this.#members.filter(
      m =>
        m.source === Sources.INVITE &&
        m.privilegeLevel === PrivilegeLevels.READ_ONLY &&
        (m.pendingEditor || m.pendingReviewer)
    ).length
  }
}

/**
 * @param {string} projectId
 * @param {string} path
 * @return {ProjectAccess|null}
 * @private
 */
function _getCachedProjectAccess(projectId, path) {
  const store = AsyncLocalStorage.storage.getStore()
  const key = `projectAccess:${projectId}`
  if (store && store[key]) {
    Metrics.inc('project_access_cache', 1, { status: 'hit', path })
    return store[key]
  }
  Metrics.inc('project_access_cache', 1, { status: 'miss', path })
  return null
}

/**
 * Cached per request. With `sharingLink` the cache is bypassed and the given
 * link is evaluated instead of the stored one.
 *
 * @param {any} projectId
 * @param {{ sharingLink?: any }} [opts]
 */
async function getProjectAccess(projectId, { sharingLink } = {}) {
  let projectAccess = sharingLink
    ? null
    : _getCachedProjectAccess(projectId, 'full')
  if (projectAccess) return projectAccess

  const project = await ProjectGetter.promises.getProject(
    projectId,
    ProjectAccess.PROJECTION
  )
  if (!project) {
    throw new Errors.NotFoundError(`no project found with id ${projectId}`)
  }
  projectAccess = await ProjectAccess.fromProject(project, { sharingLink })
  if (sharingLink) return projectAccess
  const store = AsyncLocalStorage.storage.getStore()
  const key = `projectAccess:${projectId}`
  if (store) store[key] = projectAccess
  return projectAccess
}

/**
 * As `getProjectAccess` for several projects, loading them in one query and
 * resolving each workspace once. Projects that no longer exist are left out.
 *
 * @param {Array<ObjectId | string>} projectIds
 * @return {Promise<Map<string, ProjectAccess>>}
 */
async function getProjectAccessForProjects(projectIds) {
  if (projectIds.length === 0) return new Map()
  const projects = await Project.find(
    { _id: { $in: projectIds } },
    ProjectAccess.PROJECTION
  ).exec()
  const workspaceAccessByRef = new Map()
  // @ts-ignore
  const limit = pLimit(5)
  const entries = await Promise.all(
    projects.map(project =>
      limit(async () => {
        const workspaceRef = project.workspace_ref?.toString()
        if (workspaceRef && !workspaceAccessByRef.has(workspaceRef)) {
          workspaceAccessByRef.set(workspaceRef, _getWorkspaceAccess(project))
        }
        const workspaceAccess = workspaceRef
          ? await workspaceAccessByRef.get(workspaceRef)
          : null
        const projectAccess = await ProjectAccess.fromProject(project, {
          workspaceAccess,
        })
        return /** @type {[string, ProjectAccess]} */ ([
          project._id.toString(),
          projectAccess,
        ])
      })
    )
  )
  return new Map(entries)
}

/**
 * @param {any} project
 * @return {Promise<any>}
 * @private
 */
async function _getWorkspaceAccess(project) {
  if (!project.workspace_ref) return null
  const [resolved] = await Modules.promises.hooks.fire(
    'getWorkspaceAccess',
    project.workspace_ref
  )
  return resolved ?? null
}

/**
 * @param {string} projectId
 * @return {Promise<ObjectId>}
 */
async function getProjectOwnerId(projectId) {
  const projectAccess = _getCachedProjectAccess(projectId, 'project-owner')
  if (projectAccess) return projectAccess.getOwnerId()

  const project = await ProjectGetter.promises.getProject(projectId, {
    owner_ref: true,
  })
  return project.owner_ref
}

/**
 * @param {any} projectId
 */
async function getMemberIdsWithPrivilegeLevels(projectId) {
  return (await getProjectAccess(projectId)).allMembers()
}

/**
 * @param {any} projectId
 */
async function getMemberIds(projectId) {
  return (await getProjectAccess(projectId)).memberIds()
}

/**
 * See `ProjectAccess.invitedMemberIds`.
 *
 * @param {any} projectId
 */
async function getInvitedMemberIds(projectId) {
  return (await getProjectAccess(projectId)).invitedMemberIds()
}

/**
 * @param {any} ownerId
 * @param {any} collaboratorIds
 * @param {any} readOnlyIds
 * @param {any} reviewerIds
 */
async function getInvitedMembersWithPrivilegeLevelsFromFields(
  ownerId,
  collaboratorIds,
  readOnlyIds,
  reviewerIds
) {
  const members = _getMemberIdsWithPrivilegeLevelsFromFields(
    ownerId,
    collaboratorIds,
    readOnlyIds,
    [],
    [],
    'private',
    [],
    reviewerIds,
    []
  )
  return _loadMembers(members)
}

/**
 * @param {any} userId
 * @param {any} projectId
 */
async function getMemberIdPrivilegeLevel(userId, projectId) {
  // In future if the schema changes and getting all member ids is more expensive (multiple documents)
  // then optimise this.
  if (userId == null) {
    return PrivilegeLevels.NONE
  }
  return (await getProjectAccess(projectId)).namedPrivilegeLevelForUser(userId)
}

/**
 * @param {any} projectId
 */
async function getInvitedEditCollaboratorCount(projectId) {
  return (await getProjectAccess(projectId)).countInvitedEditCollaborators()
}

/**
 * @param {any} projectId
 */
async function getInvitedPendingEditorCount(projectId) {
  return (await getProjectAccess(projectId)).countInvitedPendingEditors()
}

/**
 * @param {any} projectId
 */
async function getLinkSharingEditorCount(projectId) {
  return (await getProjectAccess(projectId)).countLinkSharingEditors()
}

/**
 * @param {any} projectId
 */
async function getLinkSharingMemberIds(projectId) {
  return (await getProjectAccess(projectId)).getLinkSharingMemberIds()
}

/**
 * @param {any} projectId
 */
async function getLinkSharingDowngradedMemberIds(projectId) {
  return (await getProjectAccess(projectId)).getLinkSharingDowngradedMemberIds()
}

/**
 * See `ProjectAccess.isUserInvitedMember`.
 *
 * @param {any} userId
 * @param {any} projectId
 */
async function isUserInvitedMemberOfProject(userId, projectId) {
  if (!userId) {
    return false
  }
  return (await getProjectAccess(projectId)).isUserInvitedMember(userId)
}

/**
 * @param {any} userId
 * @param {any} projectId
 */
async function isUserNamedMemberOfProject(userId, projectId) {
  if (!userId) {
    return false
  }
  return (await getProjectAccess(projectId)).isUserNamedMember(userId)
}

/**
 * See `ProjectAccess.isUserInvitedReadWriteMember`.
 *
 * @param {any} userId
 * @param {any} projectId
 */
async function isUserInvitedReadWriteMemberOfProject(userId, projectId) {
  if (!userId) {
    return false
  }
  return (await getProjectAccess(projectId)).isUserInvitedReadWriteMember(
    userId
  )
}

/**
 * @param {any} userId
 * @param {any} projectId
 */
async function getPublicShareTokens(userId, projectId) {
  const memberInfo = await Project.findOne(
    {
      _id: projectId,
    },
    {
      isOwner: { $eq: ['$owner_ref', userId] },
      hasTokenReadOnlyAccess: {
        $and: [
          { $in: [userId, '$tokenAccessReadOnly_refs'] },
          { $eq: ['$publicAccesLevel', PublicAccessLevels.TOKEN_BASED] },
        ],
      },
      tokens: 1,
    }
  )
    .lean()
    .exec()

  if (!memberInfo) {
    return null
  }

  // @ts-ignore
  if (memberInfo.isOwner) {
    return memberInfo.tokens
    // @ts-ignore
  } else if (memberInfo.hasTokenReadOnlyAccess) {
    return {
      // @ts-ignore
      readOnly: memberInfo.tokens.readOnly,
    }
  } else {
    return {}
  }
}

/**
 * The caller's projection plus what the link-sharing access filter reads off
 * each candidate project. No projection means the whole document.
 *
 * @param {any} fields
 */
function _withSharingLinkFields(fields) {
  if (fields == null) {
    return fields
  }
  if (typeof fields === 'string') {
    return `${fields} owner_ref sharingLink`
  }
  return { ...fields, owner_ref: 1, sharingLink: 1 }
}

/**
 * Filter link-sharing-member projects down to those the user can currently
 * access. Membership in `linkSharingMember_refs` is durable, the access it
 * grants is not: it mirrors the derivation in
 * ProjectAccess.linkPrivilegeLevelForUser.
 *
 * @param {any} userId
 * @param {any[]} projects
 * @return {Promise<any[]>}
 */
async function _filterAccessibleLinkSharingProjects(userId, projects) {
  if (projects.length === 0) {
    return []
  }
  const sharingLinkByProjectId =
    await SharingLinkGetter.promises.getSharingLinksForProjects(projects)
  // Loaded lazily: users with no group-scoped links pay nothing.
  let memberSubscriptionIds = null
  const accessible = []
  for (const project of projects) {
    const sharingLink = sharingLinkByProjectId.get(project._id.toString())
    if (!sharingLink || !sharingLink.privileges) {
      continue
    }
    if (sharingLink.subscriptionId) {
      if (memberSubscriptionIds === null) {
        const subscriptions =
          await SubscriptionLocator.promises.getMemberSubscriptions(userId)
        memberSubscriptionIds = new Set(
          subscriptions.map(subscription => subscription._id.toString())
        )
      }
      if (!memberSubscriptionIds.has(sharingLink.subscriptionId.toString())) {
        continue
      }
    }
    accessible.push(project)
  }
  return _filterOwnerEligibleProjects(accessible, sharingLinkByProjectId)
}

/**
 * Mirrors the owner gates in ProjectAccess.sharingLinkPrivilegeForUser, so
 * the dashboard does not list a project the member can no longer open.
 *
 * @param {any[]} projects
 * @param {Map<string, any>} sharingLinkByProjectId
 * @return {Promise<any[]>}
 */
async function _filterOwnerEligibleProjects(projects, sharingLinkByProjectId) {
  if (projects.length === 0) {
    return projects
  }
  const ownerIdByProjectId = new Map(
    projects.map(project => [
      project._id.toString(),
      project.owner_ref?.toString(),
    ])
  )
  const ownerInGroup = new Map()
  const eligible = []
  for (const project of projects) {
    const projectId = project._id.toString()
    const ownerId = ownerIdByProjectId.get(projectId)
    const subscriptionId = sharingLinkByProjectId.get(projectId)?.subscriptionId
    if (subscriptionId) {
      const key = `${ownerId}:${subscriptionId}`
      if (!ownerInGroup.has(key)) {
        ownerInGroup.set(
          key,
          await SubscriptionLocator.promises.hasActiveProfessionalGroupSubscription(
            ownerId,
            subscriptionId
          )
        )
      }
      if (!ownerInGroup.get(key)) {
        continue
      }
    }
    eligible.push(project)
  }
  return eligible
}

// This function returns all the projects that a user currently has access to,
// excluding projects where the user is listed in the token access fields when
// token access has been disabled.
/**
 * @param {any} userId
 * @param {any} fields
 */
async function getProjectsUserIsMemberOf(userId, fields) {
  // @ts-ignore
  const limit = pLimit(2)
  const candidateFields = _withSharingLinkFields(fields)
  const [
    readAndWrite,
    review,
    readOnly,
    tokenReadAndWrite,
    tokenReadOnly,
    linkSharingCandidates,
    // mirrors the legacy read-only token fallback in AuthorizationManager
    tokenReadOnlyCandidates,
  ] = await Promise.all([
    limit(() => Project.find({ collaberator_refs: userId }, fields).exec()),
    limit(() => Project.find({ reviewer_refs: userId }, fields).exec()),
    limit(() => Project.find({ readOnly_refs: userId }, fields).exec()),
    limit(() =>
      Project.find(
        {
          tokenAccessReadAndWrite_refs: userId,
          publicAccesLevel: PublicAccessLevels.TOKEN_BASED,
        },
        fields
      ).exec()
    ),
    limit(() =>
      Project.find(
        {
          tokenAccessReadOnly_refs: userId,
          publicAccesLevel: PublicAccessLevels.TOKEN_BASED,
        },
        fields
      ).exec()
    ),
    limit(() =>
      Project.find({ linkSharingMember_refs: userId }, candidateFields).exec()
    ),
    limit(() =>
      Project.find(
        {
          tokenAccessReadOnly_refs: userId,
          publicAccesLevel: { $ne: PublicAccessLevels.TOKEN_BASED },
        },
        candidateFields
      ).exec()
    ),
  ])

  const accessibleIds = new Set(
    (
      await _filterAccessibleLinkSharingProjects(
        userId,
        linkSharingCandidates.concat(tokenReadOnlyCandidates)
      )
    ).map(project => project._id.toString())
  )
  /** @param {any} project */
  const stillAccessible = project => accessibleIds.has(project._id.toString())

  return {
    readAndWrite,
    review,
    readOnly,
    tokenReadAndWrite,
    tokenReadOnly: tokenReadOnly.concat(
      tokenReadOnlyCandidates.filter(stillAccessible)
    ),
    linkSharing: linkSharingCandidates.filter(stillAccessible),
  }
}

// This function returns all the projects that a user is a member of, regardless of
// the current state of the project, so it includes those projects where token access
// has been disabled.
/**
 * @param {any} userId
 * @param {any} fields
 */
async function dangerouslyGetAllProjectsUserIsMemberOf(userId, fields) {
  const readAndWrite = await Project.find(
    { collaberator_refs: userId },
    fields
  ).exec()
  const readOnly = await Project.find({ readOnly_refs: userId }, fields).exec()
  const tokenReadAndWrite = await Project.find(
    { tokenAccessReadAndWrite_refs: userId },
    fields
  ).exec()
  const tokenReadOnly = await Project.find(
    { tokenAccessReadOnly_refs: userId },
    fields
  ).exec()
  const workspaceMember = await Project.find(
    { workspaceMember_refs: userId },
    fields
  ).exec()
  return {
    readAndWrite,
    readOnly,
    tokenReadAndWrite,
    tokenReadOnly,
    workspaceMember,
  }
}

/**
 * Everyone except the owner and token members, including workspace members
 * who have opened the project.
 *
 * @param {any} projectId
 */
async function getAllInvitedMembers(projectId) {
  try {
    const projectAccess = await getProjectAccess(projectId)
    const invitedMembers = await projectAccess.loadMembers()
    return invitedMembers.map(ProjectEditorHandler.buildUserModelView)
  } catch (err) {
    throw OError.tag(err, 'error getting members for project', { projectId })
  }
}

/**
 * @param {any} userId
 * @param {any} projectId
 */
async function userIsTokenMember(userId, projectId) {
  const projectAccess = _getCachedProjectAccess(projectId, 'token-member')
  if (projectAccess) return projectAccess.isUserTokenMember(userId)

  userId = new ObjectId(userId.toString())
  projectId = new ObjectId(projectId.toString())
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
  ).exec()
  return project != null
}

/**
 * @param {any} userId
 * @param {any} projectId
 */
async function userIsReadWriteTokenMember(userId, projectId) {
  const projectAccess = _getCachedProjectAccess(projectId, 'rw-token-member')
  if (projectAccess) return projectAccess.isUserReadWriteTokenMember(userId)

  userId = new ObjectId(userId.toString())
  projectId = new ObjectId(projectId.toString())
  const project = await Project.findOne(
    {
      _id: projectId,
      tokenAccessReadAndWrite_refs: userId,
    },
    {
      _id: 1,
    }
  ).exec()
  return project != null
}

/**
 * @param {ObjectId} ownerId
 * @param {ObjectId[]} collaboratorIds
 * @param {ObjectId[]} readOnlyIds
 * @param {ObjectId[]} tokenAccessIds
 * @param {ObjectId[]} tokenAccessReadOnlyIds
 * @param {PublicAccessLevel} publicAccessLevel
 * @param {ObjectId[]} pendingEditorIds
 * @param {ObjectId[]} reviewerIds
 * @param {ObjectId[]} pendingReviewerIds
 * @return {ProjectMember[]}
 * @private
 */
function _getMemberIdsWithPrivilegeLevelsFromFields(
  ownerId,
  collaboratorIds,
  readOnlyIds,
  tokenAccessIds,
  tokenAccessReadOnlyIds,
  publicAccessLevel,
  pendingEditorIds,
  reviewerIds,
  pendingReviewerIds
) {
  const members = []
  members.push({
    id: ownerId.toString(),
    privilegeLevel: PrivilegeLevels.OWNER,
    source: Sources.OWNER,
  })

  for (const memberId of collaboratorIds || []) {
    members.push({
      id: memberId.toString(),
      privilegeLevel: PrivilegeLevels.READ_AND_WRITE,
      source: Sources.INVITE,
    })
  }

  for (const memberId of reviewerIds || []) {
    members.push({
      id: memberId.toString(),
      privilegeLevel: PrivilegeLevels.REVIEW,
      source: Sources.INVITE,
    })
  }

  for (const memberId of readOnlyIds || []) {
    /** @type {ProjectMember} */
    const record = {
      id: memberId.toString(),
      privilegeLevel: PrivilegeLevels.READ_ONLY,
      source: Sources.INVITE,
    }

    if (
      pendingEditorIds?.some(/** @param {any} pe */ pe => memberId.equals(pe))
    ) {
      record.pendingEditor = true
    } else if (
      pendingReviewerIds?.some(/** @param {any} pr */ pr => memberId.equals(pr))
    ) {
      record.pendingReviewer = true
    }
    members.push(record)
  }

  if (publicAccessLevel === PublicAccessLevels.TOKEN_BASED) {
    for (const memberId of tokenAccessIds || []) {
      members.push({
        id: memberId.toString(),
        privilegeLevel: PrivilegeLevels.READ_AND_WRITE,
        source: Sources.TOKEN,
      })
    }
    for (const memberId of tokenAccessReadOnlyIds || []) {
      members.push({
        id: memberId.toString(),
        privilegeLevel: PrivilegeLevels.READ_ONLY,
        source: Sources.TOKEN,
      })
    }
  }

  return members
}

/**
 * @param {string | ObjectId} projectId
 * @param {string | ObjectId} userId
 * @return {Promise<void>}
 */
async function recordWorkspaceMember(projectId, userId) {
  await Project.updateOne(
    { _id: projectId },
    { $addToSet: { workspaceMember_refs: userId } }
  ).exec()
}

/**
 * @param {ProjectMember[]} members
 * @param {Set<string>} recordedWorkspaceMemberIds
 * @param {Set<string>} subscriptionMemberIds
 * @param {PrivilegeLevel} privilegeLevel
 * @private
 */
function _addWorkspaceMembers(
  members,
  recordedWorkspaceMemberIds,
  subscriptionMemberIds,
  privilegeLevel
) {
  if (!privilegeLevel) return
  for (const id of recordedWorkspaceMemberIds) {
    if (!subscriptionMemberIds.has(id)) continue
    if (members.some(m => m.id === id)) continue
    members.push({ id, privilegeLevel, source: Sources.WORKSPACE })
  }
}

/**
 * @param {PrivilegeLevel} [privilegeLevel]
 * @return {PrivilegeLevel}
 * @private
 */
function _workspacePrivilegeLevel(privilegeLevel) {
  if (!privilegeLevel || !WORKSPACE_PRIVILEGE_LEVELS.includes(privilegeLevel)) {
    return PrivilegeLevels.NONE
  }
  return privilegeLevel
}

/**
 * A project's own level only ever raises the workspace default, and only
 * applies while the workspace grants access at all.
 *
 * @param {PrivilegeLevel} defaultPrivilegeLevel
 * @param {any} projectPrivilegeLevel
 * @return {PrivilegeLevel}
 */
function _effectiveWorkspacePrivilegeLevel(
  defaultPrivilegeLevel,
  projectPrivilegeLevel
) {
  const projectLevel = _workspacePrivilegeLevel(projectPrivilegeLevel)
  if (
    defaultPrivilegeLevel &&
    projectLevel &&
    isPrivilegeUpgrade(defaultPrivilegeLevel, projectLevel)
  ) {
    return projectLevel
  }
  return defaultPrivilegeLevel
}

/**
 * @param {ProjectMember[]} members
 * @return {Promise<LoadedProjectMember[]>}
 * @private
 */
async function _loadMembers(members) {
  if (members.length === 0) return []
  const userIds = Array.from(new Set(members.map(m => m.id)))
  const users = new Map()
  for (const user of await UserGetter.promises.getUsers(userIds, {
    _id: 1,
    email: 1,
    features: 1,
    first_name: 1,
    last_name: 1,
    signUpDate: 1,
  })) {
    users.set(user._id.toString(), user)
  }
  return members
    .map(member => {
      const user = users.get(member.id)
      if (!user) return null
      /** @type {any} */
      const record = {
        user,
        privilegeLevel: member.privilegeLevel,
        source: member.source,
      }
      if (member.hasWorkspaceAccess) {
        record.hasWorkspaceAccess = true
      }
      if (member.managingEditor) {
        record.managingEditor = true
      }
      if (member.pendingEditor) {
        record.pendingEditor = true
      } else if (member.pendingReviewer) {
        record.pendingReviewer = true
      }
      return record
    })
    .filter(r => r != null)
}

export default {
  getMemberIdsWithPrivilegeLevels: callbackify(getMemberIdsWithPrivilegeLevels),
  getMemberIds: callbackify(getMemberIds),
  getInvitedMemberIds: callbackify(getInvitedMemberIds),
  getInvitedMembersWithPrivilegeLevelsFromFields: callbackify(
    getInvitedMembersWithPrivilegeLevelsFromFields
  ),
  getMemberIdPrivilegeLevel: callbackify(getMemberIdPrivilegeLevel),
  getProjectsUserIsMemberOf: callbackify(getProjectsUserIsMemberOf),
  dangerouslyGetAllProjectsUserIsMemberOf: callbackify(
    dangerouslyGetAllProjectsUserIsMemberOf
  ),
  isUserInvitedMemberOfProject: callbackify(isUserInvitedMemberOfProject),
  getPublicShareTokens: callbackify(getPublicShareTokens),
  userIsTokenMember: callbackify(userIsTokenMember),
  getAllInvitedMembers: callbackify(getAllInvitedMembers),
  recordWorkspaceMember: callbackify(recordWorkspaceMember),
  promises: {
    getProjectAccess,
    getProjectAccessForProjects,
    getMemberIdsWithPrivilegeLevels,
    getMemberIds,
    getInvitedMemberIds,
    getInvitedMembersWithPrivilegeLevelsFromFields,
    getMemberIdPrivilegeLevel,
    getInvitedEditCollaboratorCount,
    getInvitedPendingEditorCount,
    getLinkSharingEditorCount,
    getLinkSharingMemberIds,
    getLinkSharingDowngradedMemberIds,
    getProjectsUserIsMemberOf,
    dangerouslyGetAllProjectsUserIsMemberOf,
    isUserInvitedMemberOfProject,
    isUserInvitedReadWriteMemberOfProject,
    isUserNamedMemberOfProject,
    getPublicShareTokens,
    userIsTokenMember,
    userIsReadWriteTokenMember,
    getAllInvitedMembers,
    getProjectOwnerId,
    recordWorkspaceMember,
  },
  ProjectAccess,
}
