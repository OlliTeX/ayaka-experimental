import MemberPrivileges from './member-privileges'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import MemberAvatar from '@/features/share-project-modal/components/member-avatar'
import { ProjectMember } from '@/shared/context/types/project-metadata'
import { useFeatureFlag } from '@/shared/context/split-test-context'

export default function ViewMember({ member }: { member: ProjectMember }) {
  const isManagingEditorEnabled = useFeatureFlag('workspace-managing-editor')

  return (
    <ShareProjectModalRow>
      <div className="d-inline-flex align-items-center h5 m-0 gap-2">
        <MemberAvatar user={member} />
        <div className="px-2">{member.email}</div>
      </div>
      <div className="h5 m-0 px-4 fw-semibold">
        <div className="form-control-plaintext border-0">
          <MemberPrivileges
            privileges={member.privileges}
            managingEditor={isManagingEditorEnabled && member.managingEditor}
          />
        </div>
      </div>
    </ShareProjectModalRow>
  )
}
