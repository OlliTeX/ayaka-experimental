import express from 'express'
import { ParamsDictionary, Query } from 'express-serve-static-core'
import {
  GetProjectsRequestBody,
  GetProjectsResponseBody,
  ProjectAccessLevel,
  UserRef,
} from '../../../../types/project/dashboard/api'
import { Folder } from '../../../../types/folder'
import { ObjectId } from 'mongodb-legacy'
import { Source } from '../Authorization/types'

export type GetProjectsRequest = express.Request<
  ParamsDictionary,
  GetProjectsResponseBody,
  GetProjectsRequestBody,
  Query
>

export type GetProjectsResponse = express.Response<GetProjectsResponseBody>

export type MongoProject = {
  _id: string
  name: string
  compiler?: string
  lastUpdated: Date
  lastUpdatedBy: string
  publicAccesLevel: string
  readOnly: boolean
  archived: ObjectId[]
  trashed: ObjectId[]
  owner_ref: string
  workspace_ref?: string | null
  workspaceMember_refs?: string[]
  workspaceTrashed?: Date | null
  workspacePrivilegeLevel?: string
  tokens: {
    readOnly: string[]
    readAndWrite: string[]
    readAndWritePrefix: string[]
  }[]
}

export type MongoTag = {
  user_id: string
  name: string
  color?: string | null
  project_ids?: string[]
}

export type AllUsersProjects = {
  owned: MongoProject[]
  readAndWrite: MongoProject[]
  readOnly: MongoProject[]
  tokenReadAndWrite: MongoProject[]
  tokenReadOnly: MongoProject[]
  review: MongoProject[]
  linkSharing: MongoProject[]
}

/**
 * The workspace projects that only the dashboard sees: those the user has
 * opened, by the level their workspace grants, and, apart from them, every
 * project trashed for its whole workspace.
 */
export type WorkspaceProjects = {
  workspaceReadOnly: MongoProject[]
  workspaceReview: MongoProject[]
  workspaceReadAndWrite: MongoProject[]
  workspaceTrashed?: MongoProject[]
}

export type FormattedProject = {
  id: string
  name: string
  compiler?: 'typst' | 'latex'
  owner_ref?: string | null
  owner?
  lastUpdated: Date
  lastUpdatedBy: string | null | UserRef
  archived: boolean
  trashed: boolean
  accessLevel: ProjectAccessLevel
  source: Source
  workspaceId?: string | null
  joined: boolean
}

export type ProjectDoc = {
  _id: ObjectId
  name: string
  lines: string[]
  rev: number
  folder: Folder
}

export type ProjectFile = {
  _id: ObjectId
  name: string
  hash: string
  rev: number
  folder: Folder
}

export type ProjectStructureDocChange = {
  doc: { _id: ObjectId | string }
  path: string
  docLines?: string
  ranges?: object
}

export type ProjectStructureFileChange = {
  file: { _id: ObjectId | string; hash?: string }
  path: string
}

/**
 * A change to a project's file tree, as the entities it touched before and
 * after it. An entity present in both under different paths was renamed or
 * moved; one present in only one of them was added or deleted.
 */
export type ProjectStructureChanges = {
  oldDocs?: ProjectStructureDocChange[]
  newDocs?: ProjectStructureDocChange[]
  oldFiles?: ProjectStructureFileChange[]
  newFiles?: ProjectStructureFileChange[]
  newProject?: { version?: number }
}
