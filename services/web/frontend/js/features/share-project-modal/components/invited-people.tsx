import { useTranslation } from 'react-i18next'
import OwnerInfo from '@/features/share-project-modal/components/owner-info'
import EditMember from '@/features/share-project-modal/components/edit-member'
import ViewMember from '@/features/share-project-modal/components/view-member'
import Invite from '@/features/share-project-modal/components/invite'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import { ProjectMember } from '@/shared/context/types/project-metadata'
import { useScrollFades } from '@/features/share-project-modal/hooks/use-scroll-fades'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'

const [shareModalWorkspaceAccessRowModule] = importOverleafModules(
  'shareModalWorkspaceAccessRow'
) as { import: { default: React.ComponentType }; path: string }[]

const ShareModalWorkspaceAccessRow =
  shareModalWorkspaceAccessRowModule?.import.default

type InvitedPeopleProps = {
  hasTrackChangesFeature: boolean
  sortedMembers: ProjectMember[]
  invites?: ProjectMember[]
}

function InvitedPeople({
  hasTrackChangesFeature,
  sortedMembers,
  invites,
}: InvitedPeopleProps) {
  const { t } = useTranslation()
  const canManageAccess = useCanManageAccess()
  const rowCount = 1 + sortedMembers.length + (invites?.length ?? 0)
  const { ref: listRef, onScroll } = useScrollFades(rowCount)

  return (
    <>
      <h3 id="invited-people-heading" className="h4 fw-normal mt-3 mb-2 pt-1">
        {t('invited_people')}
      </h3>
      <div
        ref={listRef}
        onScroll={onScroll}
        role="group"
        aria-labelledby="invited-people-heading"
        className="invited-people-list"
      >
        <OwnerInfo />
        {sortedMembers.map(member =>
          canManageAccess ? (
            <EditMember
              key={member._id}
              member={member}
              hasBeenDowngraded={Boolean(
                member.pendingEditor || member.pendingReviewer
              )}
              isReviewerOnFreeProject={
                member.privileges === 'review' && !hasTrackChangesFeature
              }
            />
          ) : (
            <ViewMember key={member._id} member={member} />
          )
        )}

        {(invites || []).map(invite => (
          <Invite
            key={invite._id}
            invite={invite}
            canManageAccess={canManageAccess}
          />
        ))}
        {ShareModalWorkspaceAccessRow && <ShareModalWorkspaceAccessRow />}
      </div>
    </>
  )
}

export default InvitedPeople
