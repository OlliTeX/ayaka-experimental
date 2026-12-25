import { SortingOrder } from '../../sorting-order'
import { MergeAndOverride } from '../../utils'
import { Source } from '../../../app/src/Features/Authorization/types'
import { Workspace } from '../../workspaces'

export type Page = {
  size: number
  lastId?: string
}

export type Sort = {
  by: 'lastUpdated' | 'title' | 'owner'
  order: SortingOrder
}

export type Filters = {
  ownedByUser?: boolean
  sharedWithUser?: boolean
  archived?: boolean
  trashed?: boolean
  tag?: string | null
  search?: string
}

export type GetProjectsRequestBody = {
  page: Page
  sort: Sort
  filters: Filters
}

export type UserRef = {
  id: string
  email: string
  firstName: string
  lastName: string
}

export type ProjectAccessLevel =
  | 'owner'
  | 'readWrite'
  | 'readOnly'
  | 'readAndWrite'
  | 'review'

export type ProjectApi = {
  id: string
  name: string
  owner?: UserRef
  lastUpdated: Date
  lastUpdatedBy: UserRef | null
  archived: boolean
  trashed: boolean
  accessLevel: ProjectAccessLevel
  source: Source
  workspaceId?: string
  /**
   * Whether the user has joined the project rather than only being able to see
   * it through a shared workspace they belong to. Workspace projects without
   * it are treated as not joined.
   */
  joined?: boolean
  compiler?: 'typst' | 'latex'
}

export type Project = MergeAndOverride<
  ProjectApi,
  {
    lastUpdated: string
    selected?: boolean
  }
>

export type GetProjectsResponseBody = {
  totalSize: number
  projects: Project[]
}

export type GetWorkspaceProjectsResponseBody = GetProjectsResponseBody & {
  workspace: Workspace
  members: UserRef[]
  totalMembers: number
}

export type ClonedProject = {
  project_id: string
  name: string
  lastUpdated: string
  workspaceId?: string
  owner: {
    _id: string
    email: string
    first_name: string
    last_name: string
  }
}
