import { Project } from '../../../../../types/project'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'

export type JoinProjectPayloadProject = Pick<
  Project,
  Exclude<keyof Project, ['rootDocId', 'publicAccessLevel']>
> & {
  rootDoc_id?: string
  /**
   * Where the root doc is, sent in place of `rootDoc_id` for a project whose file tree
   * lives in history: an entity there is named by its pathname, so a mongo id names
   * nothing in the tree. Never sent alongside `rootDoc_id`.
   */
  rootDocPath?: string
  mainBibliographyDoc_id?: string
  /**
   * Where the main bibliography is, sent in place of `mainBibliographyDoc_id` for the
   * same reason as `rootDocPath`. Never sent alongside `mainBibliographyDoc_id`.
   */
  mainBibliographyDocPath?: string
  publicAccesLevel?: string
}

export type JoinProjectPayload = {
  permissionsLevel: PermissionsLevel
  project: JoinProjectPayloadProject
  protocolVersion: number
  publicId: string
}
