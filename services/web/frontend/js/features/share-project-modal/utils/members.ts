import type {
  ProjectMember,
  ProjectOwner,
  ProjectWorkspace,
} from '@/shared/context/types/project-metadata'
import type { WorkspacePrivilegeLevel } from '@ol-types/workspaces'

/**
 * Members who reach the project only through its shared workspace are left out.
 * They hold no grant to change — their privilege is derived from the workspace
 * on every load — and they consume no collaborator slot.
 */
export function getNamedMembers(members: ProjectMember[] | undefined) {
  return (members ?? []).filter(member => member.source !== 'workspace')
}

export function getNamedMemberEmails(members: ProjectMember[] | undefined) {
  return getNamedMembers(members)
    .map(member => member.email.toLowerCase())
    .sort()
}

const PRIVILEGE_RANK: Record<WorkspacePrivilegeLevel, number> = {
  readOnly: 0,
  review: 1,
  readAndWrite: 2,
}

export function isBelowWorkspacePrivilege(
  privilege: string,
  workspace: ProjectWorkspace
) {
  const rank = PRIVILEGE_RANK[privilege as WorkspacePrivilegeLevel]
  if (rank === undefined) {
    return false
  }
  return rank < PRIVILEGE_RANK[workspace.privilegeLevel]
}

export function isMemberBelowWorkspacePrivilege(
  privilege: string,
  member: ProjectMember,
  workspace: ProjectWorkspace | undefined
) {
  if (!workspace || !member.hasWorkspaceAccess) {
    return false
  }
  return isBelowWorkspacePrivilege(privilege, workspace)
}

export function isBelowWorkspaceDefaultPrivilege(
  privilege: string,
  workspace: ProjectWorkspace | undefined
) {
  const rank = PRIVILEGE_RANK[privilege as WorkspacePrivilegeLevel]
  if (!workspace || rank === undefined) {
    return false
  }
  return rank < PRIVILEGE_RANK[workspace.defaultPrivilegeLevel]
}

export function countManagingEditors(
  owner: ProjectOwner | undefined,
  members: ProjectMember[] | undefined
) {
  return (
    (owner?.managingEditor ? 1 : 0) +
    (members ?? []).filter(member => member.managingEditor).length
  )
}
