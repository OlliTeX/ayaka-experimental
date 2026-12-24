// @ts-check

/**
 * The dashboard access levels are not privilege levels: an invited editor is
 * `readWrite` while read/write token access is `readAndWrite`, and the two are
 * equivalent.
 *
 * @type {Record<string, number>}
 */
const PROJECT_ACCESS_LEVEL_RANK = {
  readOnly: 0,
  review: 1,
  readWrite: 2,
  readAndWrite: 2,
  owner: 3,
}

/**
 * @type {Record<string, string>}
 */
export const PROJECT_ACCESS_LEVEL_BY_PRIVILEGE_LEVEL = {
  readOnly: 'readOnly',
  review: 'review',
  readAndWrite: 'readWrite',
}

/**
 * @param {string} candidate
 * @param {string} current
 * @returns {boolean}
 */
export function isHigherProjectAccessLevel(candidate, current) {
  return (
    (PROJECT_ACCESS_LEVEL_RANK[candidate] ?? -1) >
    (PROJECT_ACCESS_LEVEL_RANK[current] ?? -1)
  )
}

/**
 * The higher of a project's direct access level and the level the workspace it
 * belongs to grants: the workspace default, raised by the project's own level.
 * Neither applies unless the user is in the workspace (`workspaceLevels`).
 *
 * @param {string} accessLevel
 * @param {string | null | undefined} workspaceId
 * @param {Record<string, string>} [workspaceLevels]
 * @param {string} [projectWorkspacePrivilegeLevel]
 * @returns {string}
 */
export function effectiveProjectAccessLevel(
  accessLevel,
  workspaceId,
  workspaceLevels,
  projectWorkspacePrivilegeLevel
) {
  const privilegeLevel = workspaceId
    ? workspaceLevels?.[workspaceId]
    : undefined
  let workspaceLevel =
    PROJECT_ACCESS_LEVEL_BY_PRIVILEGE_LEVEL[privilegeLevel ?? '']
  const projectLevel =
    PROJECT_ACCESS_LEVEL_BY_PRIVILEGE_LEVEL[
      projectWorkspacePrivilegeLevel ?? ''
    ]
  if (
    workspaceLevel &&
    projectLevel &&
    isHigherProjectAccessLevel(projectLevel, workspaceLevel)
  ) {
    workspaceLevel = projectLevel
  }

  if (
    workspaceLevel &&
    isHigherProjectAccessLevel(workspaceLevel, accessLevel)
  ) {
    return workspaceLevel
  }

  return accessLevel
}
