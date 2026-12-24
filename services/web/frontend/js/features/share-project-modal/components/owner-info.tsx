import { useProjectContext } from '@/shared/context/project-context'
import { useTranslation } from 'react-i18next'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import MemberAvatar from '@/features/share-project-modal/components/member-avatar'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import ManagingEditorLabel from '@/features/share-project-modal/components/managing-editor-label'
import { countManagingEditors } from '@/features/share-project-modal/utils/members'

export default function OwnerInfo() {
  const isManagingEditorEnabled = useFeatureFlag('workspace-managing-editor')
  const { t } = useTranslation()
  const { project } = useProjectContext()
  const canManageAccess = useCanManageAccess()

  const isManagingEditor = Boolean(
    isManagingEditorEnabled && project?.owner.managingEditor
  )

  return (
    <ShareProjectModalRow>
      <div className="d-inline-flex align-items-center h5 m-0 gap-2">
        <MemberAvatar user={project?.owner} />
        <div className="px-2">{project?.owner.email}</div>
      </div>
      {isManagingEditor ? (
        <ManagingEditorLabel
          isOnlyManagingEditor={
            canManageAccess &&
            countManagingEditors(project?.owner, project?.members) === 1
          }
        />
      ) : (
        <div className="h5 m-0 px-4 fw-semibold">
          <div className="form-control-plaintext border-0">{t('owner')}</div>
        </div>
      )}
    </ShareProjectModalRow>
  )
}
