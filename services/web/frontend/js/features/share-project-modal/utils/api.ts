import {
  GrantedPrivilegeLevel,
  ProjectMember,
  RequestedPrivilegeLevel,
} from '@/shared/context/types/project-metadata'
import {
  deleteJSON,
  getJSON,
  postJSON,
  putJSON,
} from '../../../infrastructure/fetch-json'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'
import { useFetchWithRecaptcha } from '@/shared/hooks/fetch-with-recaptcha/fetch-with-recaptcha'

export type SharingLinkPrivileges =
  | 'readAndWrite'
  | 'review'
  | 'readOnly'
  | false

export type SharingLinkData = {
  token: string
  privileges: SharingLinkPrivileges
  subscriptionId?: string
  // true when link-sharing editors are currently limited to viewing because the
  // project is over its collaborator limit
  downgraded?: boolean
}

export function getSharingLink(projectId: string) {
  return getJSON<SharingLinkData>(`/project/${projectId}/sharing-link`)
}

export function updateSharingLink(
  projectId: string,
  data: Pick<SharingLinkData, 'privileges' | 'subscriptionId'>
) {
  return postJSON<SharingLinkData>(`/project/${projectId}/sharing-link`, {
    body: data,
  })
}

export function sendInviteParams(
  projectId: string,
  email: string,
  privileges: PermissionsLevel
) {
  return [
    `/project/${projectId}/invite`,
    {
      body: {
        email, // TODO: normalisedEmail?
        privileges,
      },
    },
  ] as const
}

export function checkInvitee(projectId: string, email: string) {
  return postJSON<{ allowed: boolean }>(`/project/${projectId}/invite/check`, {
    body: { email },
  })
}

export function useSendInvite() {
  return useFetchWithRecaptcha(postJSON, { action: 'invite' })
}

export function resendInvite(projectId: string, invite: ProjectMember) {
  return postJSON(`/project/${projectId}/invite/${invite._id}/resend`)
}

export function revokeInvite(projectId: string, invite: ProjectMember) {
  return deleteJSON(`/project/${projectId}/invite/${invite._id}`)
}

export function updateMember(
  projectId: string,
  member: ProjectMember,
  data: { privilegeLevel: PermissionsLevel; managingEditor?: boolean }
) {
  return putJSON(`/project/${projectId}/users/${member._id}`, {
    body: data,
  })
}

export function removeMemberFromProject(
  projectId: string,
  member: ProjectMember
) {
  return deleteJSON(`/project/${projectId}/users/${member._id}`)
}

export function requestAccess(
  projectId: string,
  privilegeLevel: RequestedPrivilegeLevel
) {
  return postJSON(`/project/${projectId}/request-access`, {
    body: { privilegeLevel },
  })
}

// Where the owner acted on the request, recorded with the analytics event.
export type AccessRequestSource = 'share-modal' | 'project-list'

export function declineAccessRequest(
  projectId: string,
  userId: string,
  notify: boolean,
  source: AccessRequestSource
) {
  return deleteJSON(`/project/${projectId}/access-requests/${userId}`, {
    body: { notify, source },
  })
}

export function grantAccessRequest(
  projectId: string,
  userId: string,
  privilegeLevel: GrantedPrivilegeLevel,
  notify: boolean,
  source: AccessRequestSource
) {
  return postJSON(`/project/${projectId}/access-requests/${userId}/grant`, {
    body: { privilegeLevel, notify, source },
  })
}

// Matches the bulk routes' validation
export const MAX_BULK_ACCESS_REQUESTS = 50

export type AccessRequestGrant = {
  userId: string
  privilegeLevel: GrantedPrivilegeLevel
}

export function grantAccessRequests(
  projectId: string,
  requests: AccessRequestGrant[],
  notify: boolean,
  source: AccessRequestSource
) {
  return postJSON(`/project/${projectId}/access-requests/grant`, {
    body: { requests, notify, source },
  })
}

export function declineAccessRequests(
  projectId: string,
  userIds: string[],
  notify: boolean,
  source: AccessRequestSource
) {
  return postJSON(`/project/${projectId}/access-requests/decline`, {
    body: { userIds, notify, source },
  })
}

export function transferProjectOwnership(
  projectId: string,
  member: ProjectMember
) {
  return postJSON(`/project/${projectId}/transfer-ownership`, {
    body: {
      user_id: member._id,
    },
  })
}

export function setPublicAccessLevel(
  projectId: string,
  publicAccessLevel: string
) {
  return postJSON(`/project/${projectId}/settings/admin`, {
    body: { publicAccessLevel },
  })
}

export function listProjectMembers(projectId: string) {
  return getJSON(`/project/${projectId}/members`)
}

export function listProjectAccessRequests(projectId: string) {
  return getJSON(`/project/${projectId}/access-requests`)
}

export function listProjectInvites(projectId: string) {
  return getJSON(`/project/${projectId}/invites`)
}
