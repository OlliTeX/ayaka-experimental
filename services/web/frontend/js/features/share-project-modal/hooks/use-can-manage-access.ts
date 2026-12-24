import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import { useFeatureFlag } from '@/shared/context/split-test-context'

// Matches AuthorizationManager.canUserManageProjectAccess: the owner, and
// managing editors and the workspace's group admins and managers while the
// feature is on.
export function useCanManageAccess() {
  const { project } = useProjectContext()
  const user = useUserContext()
  const isManagingEditorEnabled = useFeatureFlag('workspace-managing-editor')

  if (!project || !user.id) {
    return false
  }
  if (project.owner?._id === user.id) {
    return true
  }
  if (!isManagingEditorEnabled) {
    return false
  }
  return (
    Boolean(project.workspace?.isAdminOrManager) ||
    Boolean(
      project.members?.some(
        member => member._id === user.id && member.managingEditor
      )
    )
  )
}
