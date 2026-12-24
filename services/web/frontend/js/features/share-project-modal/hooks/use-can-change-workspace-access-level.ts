import { useProjectContext } from '@/shared/context/project-context'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { useCanManageAccess } from './use-can-manage-access'

export function useCanChangeWorkspaceAccessLevel() {
  const { project } = useProjectContext()
  const canManageAccess = useCanManageAccess()
  const isManagingEditorEnabled = useFeatureFlag('workspace-managing-editor')
  const workspace = project?.workspace

  if (!workspace || !isManagingEditorEnabled || !canManageAccess) {
    return false
  }
  // Mirrors the server: a group admin or manager without a license can't raise
  // the group's access.
  if (workspace.isAdminOrManager && !workspace.hasLicense) {
    return false
  }
  // The project's own level can only raise the workspace default.
  return workspace.defaultPrivilegeLevel !== 'readAndWrite'
}
