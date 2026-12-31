export type RestoredEntity = {
  id: string
  type: 'doc' | 'file'
}

export type RestoredPath = {
  path: string
  /** the version history stands at after the restore */
  version: number
}

/**
 * Below the stage where history owns the file tree, a restore creates and
 * names a mongo entity; at or above it, there's no entity -- just a pathname.
 */
export type RestoreFileResponse = RestoredEntity | RestoredPath

export type RestoredPaths = {
  paths: string[]
  version: number
}

export type RestoreProjectResponse =
  | Array<RestoredEntity & { path: string }>
  | RestoredPaths

/**
 * Discriminated on the absence of `id`, since the legacy per-entity shape also
 * carries a `path`.
 */
export function isRestoredPath(
  response: RestoreFileResponse
): response is RestoredPath {
  return !('id' in response)
}

/** Whether a project restore answered with pathnames rather than entities. */
export function isRestoredPaths(
  response: RestoreProjectResponse
): response is RestoredPaths {
  return !Array.isArray(response)
}
