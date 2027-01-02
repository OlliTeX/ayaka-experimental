import { Meta } from './shared'
import { Label } from './label'

export type Version = number

export interface ProjectOp {
  add?: { pathname: string }
  rename?: { pathname: string; newPathname: string }
  remove?: { pathname: string }
  atV: Version
}

export interface UpdateRange {
  fromV: Version
  toV: Version
  fromVTimestamp: number
  toVTimestamp: number
}

export interface Update {
  fromV: Version
  toV: Version
  meta: Meta
  labels: Label[]
  pathnames: string[]
  project_ops: ProjectOp[]
}

interface LoadedUpdateMeta extends Meta {
  first_in_day?: true
}

export interface LoadedUpdate extends Update {
  meta: LoadedUpdateMeta
}

export type FetchUpdatesResponse = {
  updates: Update[]
  nextBeforeTimestamp?: number
}
