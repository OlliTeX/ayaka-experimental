import { useMemo } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import { getNamedMembers } from '@/features/share-project-modal/utils/members'
import type {
  EditAccessRequest,
  ProjectMember,
} from '@/shared/context/types/project-metadata'

/*
 * How the collaborator limit works (the view of whoever manages access)
 *
 * A "collaborator" is a named member holding an edit-capable role: editor
 * (readAndWrite) or reviewer (review). Viewers (readOnly), the owner and
 * members who only reach the project through its workspace never count. An
 * outstanding invite for an editor or reviewer counts as if it were already
 * accepted, so a slot can't be promised twice.
 *
 * Precedence for the plan's slots, highest first:
 *   1. named editors and reviewers
 *   2. pending members: named members the backend has parked at viewer with
 *      `pendingEditor` / `pendingReviewer` set, because the project went over
 *      the limit (a downgrade, a transfer, a removed subscription). They keep
 *      a reservation and are reinstated automatically once
 *      editors + pending fits inside the limit again.
 *   3. outstanding edit invites
 *   4. sharing-link members, first come first served by join order. Whatever
 *      the link grants, the members beyond the remaining slots are held at
 *      view only ("downgraded") until a slot frees up.
 *
 * Enforcement (`CollaboratorsLimitHandler.enforceCollaboratorLimit`) runs
 * after every membership change. If named editors exceed the limit it demotes
 * every editor and reviewer to pending at once rather than picking victims,
 * which is why over-limit projects show the "access levels changed" notice
 * instead of a partially working team.
 *
 * Two different questions fall out of this, and the hook answers both:
 *   - `slotsLeft`: can a named collaborator be added or promoted? Pending
 *     members are ignored, matching the invite and role-change checks.
 *   - `linkSlotsLeft`: can the sharing link still hand out edit access?
 *     Pending members are reserved here, matching enforcement.
 * A reviewer asking to become an editor already holds a slot, so granting it
 * costs nothing (`needsNewSlot`).
 */

// Free plan default; the backend always sends a value, so this only covers
// the moment before the project has loaded.
const DEFAULT_COLLABORATOR_LIMIT = 1

export type CollaboratorSlots = {
  limit: number
  isUnlimited: boolean
  /** Named editors and reviewers plus outstanding edit invites. */
  used: number
  /** Named members held at viewer until a slot frees up. */
  pending: number
  /** Slots a new named editor or reviewer could take. */
  slotsLeft: number
  /**
   * Slots the sharing link can hand out. Link members queue behind pending
   * members, so this can be zero while `slotsLeft` is not.
   */
  linkSlotsLeft: number
  canAddCollaborators: boolean
  hasExceededCollaboratorLimit: boolean
  haveAnyEditorsBeenDowngraded: boolean
  somePendingEditorsResolved: boolean
}

export function isEditPrivilege(
  privilege: EditAccessRequest['currentPrivilegeLevel']
) {
  return privilege === 'readAndWrite' || privilege === 'review'
}

/**
 * Granting a request only takes a slot when the requester doesn't already
 * hold one as an editor or reviewer, which matches the backend's
 * `canChangeCollaboratorPrivilegeLevel`.
 */
export function needsNewSlot(
  request: Pick<EditAccessRequest, 'currentPrivilegeLevel'>
) {
  return !isEditPrivilege(request.currentPrivilegeLevel)
}

export function computeCollaboratorSlots({
  members,
  invites,
  limit,
  canManageAccess,
}: {
  members: ProjectMember[] | undefined
  invites: ProjectMember[] | undefined
  limit: number
  canManageAccess: boolean
}): CollaboratorSlots {
  const namedMembers = getNamedMembers(members)
  const editMembers = namedMembers.filter(m => isEditPrivilege(m.privileges))
  const pendingMembers = namedMembers.filter(
    m => m.pendingEditor || m.pendingReviewer
  )
  const editInvites = (invites ?? []).filter(i => isEditPrivilege(i.privileges))

  const isUnlimited = limit === -1
  const used = editMembers.length + editInvites.length
  const pending = pendingMembers.length
  const slotsLeft = isUnlimited ? Infinity : Math.max(0, limit - used)
  const linkSlotsLeft = isUnlimited
    ? Infinity
    : Math.max(0, limit - used - pending)

  return {
    limit,
    isUnlimited,
    used,
    pending,
    slotsLeft,
    linkSlotsLeft,
    canAddCollaborators: canManageAccess && slotsLeft > 0,
    hasExceededCollaboratorLimit:
      canManageAccess && !isUnlimited && editMembers.length > limit,
    haveAnyEditorsBeenDowngraded:
      canManageAccess && !isUnlimited && pending > 0,
    somePendingEditorsResolved:
      canManageAccess && editMembers.length > 0 && pending > 0,
  }
}

/**
 * The single source for collaborator-limit maths in the share modal. Only
 * those who can manage access (the owner, and managing editors) can act on the
 * limit, so every flag is false for other members.
 */
export default function useCollaboratorSlots(): CollaboratorSlots {
  const { project, features } = useProjectContext()
  const canManageAccess = useCanManageAccess()
  const members = project?.members
  const invites = project?.invites
  const limit = features.collaborators ?? DEFAULT_COLLABORATOR_LIMIT

  return useMemo(
    () =>
      computeCollaboratorSlots({ members, invites, limit, canManageAccess }),
    [members, invites, limit, canManageAccess]
  )
}
