export type DeletedDoc = {
  _id: string
  name: string
  deletedAt: string
}

export type ProjectAuditLogEntry = {
  operation: string
  initiatorId?: string
  ipAddress?: string
  timestamp: string
  info: {
    previousOwnerId?: string
    newOwnerId?: string
    publicAccessLevel?: string
    privileges?: string
    inviteId?: string
    userId?: string
    role?: string
  }
}

export type ProjectUser = {
  _id: string
  email: string
}

export type ProjectMember = {
  user: ProjectUser
  privilegeLevel: string
}

export type ProjectViewFields = {
  _createdAt: string
  _historyId: string | number
  _members: ProjectMember[]
  _tokenReadOnlyUsers: ProjectUser[]
  _tokenReadAndWriteUsers: ProjectUser[]
}

export type DeletedProject = ProjectViewFields & {
  _id: string
  deleterData: {
    deleterId: string
    deleterIpAddress?: string
    deletedAt: string
    deletedProjectId: string
    deletedProjectOwnerId: string
    deletedProjectReadWriteToken?: string
    deletedProjectReadOnlyToken?: string
    deletedProjectLastUpdatedAt?: string
  }
  project: {
    _id: string
    name?: string
    lastOpened?: string
    publicAccesLevel?: string
    brandVariationId?: string
  } | null
}

export type LinkSharingMember = {
  _id: string
  email: string | null
  privilegeLevel: string
  downgraded: boolean
}

export type DocSnapshot = {
  _id: string
  pathname: string
  ts: string
}

export type GithubSyncData = {
  enabled: boolean
  repo?: string
  mergeStatus?: string
  unmergedBranch?: string
  ownerEmail?: string
  ownerId?: string
  unmergedCommits?: { message: string; sha: string }[]
  diverged?: boolean
  statusError?: string
  commitsError?: string
  error?: string
}
