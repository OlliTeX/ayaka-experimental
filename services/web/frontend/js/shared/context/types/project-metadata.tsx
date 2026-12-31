import { UserId } from '../../../../../types/user'
import { PublicAccessLevel } from '../../../../../types/public-access-level'
import { ProjectSettings } from '@/features/ide-settings/utils/api'
import { Folder } from '../../../../../types/folder'
import { ExtractStrict } from '../../../../../types/utils'
import { Source } from '../../../../../app/src/Features/Authorization/types'
import {
  Workspace,
  WorkspacePrivilegeLevel,
} from '../../../../../types/workspaces'

export type ProjectMember = {
  _id: UserId
  privileges: 'readOnly' | 'readAndWrite' | 'review'
  source?: Source
  hasWorkspaceAccess?: boolean
  email: string
  first_name: string
  last_name: string
  pendingEditor?: boolean
  pendingReviewer?: boolean
  managingEditor?: boolean
}

export type ProjectWorkspace = Omit<Workspace, 'subscriptionId'> & {
  defaultPrivilegeLevel: WorkspacePrivilegeLevel
  isAdmin?: boolean
  hasLicense?: boolean
}

export type ProjectOwner = {
  _id: UserId
  email: string
  first_name: string
  last_name: string
  privileges: string
  signUpDate: string
  managingEditor?: boolean
}

// The privilege levels a viewer/reviewer may request (never 'readOnly' or
// 'owner'). Derived from the collaborator union so the literals aren't
// duplicated across the request-access UI and API helpers.
export type RequestedPrivilegeLevel = ExtractStrict<
  ProjectMember['privileges'],
  'readAndWrite' | 'review'
>

// What an owner can grant in answer to a request: either requested level, or
// view only, which takes no collaborator slot
export type GrantedPrivilegeLevel = ExtractStrict<
  ProjectMember['privileges'],
  'readAndWrite' | 'review' | 'readOnly'
>

export type EditAccessRequest = {
  _id: UserId
  email: string
  first_name: string
  last_name: string
  privilegeLevel: RequestedPrivilegeLevel
  // the requester's *current* privilege on the project, so the owner UI can
  // tell whether granting would consume a new collaborator slot. 'notInvited'
  // when they aren't on the invited list (e.g. only reach it through a link
  // or workspace)
  currentPrivilegeLevel: ProjectMember['privileges'] | 'notInvited'
  hasWorkspaceAccess: boolean
  requestedAt: string
}

export type MyAccessRequest = Pick<
  EditAccessRequest,
  'privilegeLevel' | 'requestedAt'
> | null

export interface ProjectMetadata extends ProjectSettings {
  _id: string
  members: ProjectMember[]
  invites: ProjectMember[]
  editAccessRequests?: EditAccessRequest[]
  myAccessRequest?: MyAccessRequest
  features: {
    collaborators?: number
    compileGroup?: 'alpha' | 'standard' | 'priority'
    trackChanges?: boolean
    trackChangesVisible?: boolean
    references?: boolean
    mendeley?: boolean
    zotero?: boolean
    versioning?: boolean
    gitBridge?: boolean
    referencesSearch?: boolean
    github?: boolean
  }
  publicAccessLevel?: PublicAccessLevel
  workspace?: ProjectWorkspace
  owner: ProjectOwner
  rootFolder?: Folder[]
  trackChangesState?: false | TrackChangesStateData
}

// The explicit per-user track changes format, keyed by user id. The
// `__guests__` key toggles track changes for link-sharing guests (it is still
// used by some Server Pro organisations)
export type TrackChangesStateData = Partial<
  Record<UserId | '__guests__', boolean>
>

export type ProjectUpdate = Partial<ProjectMetadata>
