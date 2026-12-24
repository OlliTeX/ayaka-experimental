import SendInvites from './send-invites'
import SendInvitesNotice from './send-invites-notice'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import { useProjectContext } from '@/shared/context/project-context'
import { useMemo } from 'react'
import RecaptchaConditions from '@/shared/components/recaptcha-conditions'
import getMeta from '@/utils/meta'
import { ErrorNotification } from '@/features/share-project-modal/components/error-message'
import ProjectAccess from '@/features/share-project-modal/components/project-access'
import InvitedPeople from '@/features/share-project-modal/components/invited-people'
import { getNamedMembers } from '@/features/share-project-modal/utils/members'
import type { ProjectMember } from '@/shared/context/types/project-metadata'
import type { ShareModalScreen } from './share-project-modal-content'

type ShareModalBodyProps = {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
  error?: string
}

export default function ShareModalBody({
  setScreen,
  error,
}: ShareModalBodyProps) {
  const { project, features } = useProjectContext()
  const isSaas = getMeta('ol-isSaas')
  const { recaptchaDisabled } = getMeta('ol-ExposedSettings')
  const { members: allMembers, invites } = project || {}
  const canManageAccess = useCanManageAccess()

  const members = useMemo(() => getNamedMembers(allMembers), [allMembers])

  const sortedMembers = useMemo(() => {
    if (!members) {
      return []
    }
    return [
      ...members.filter(member => member.privileges === 'readAndWrite'),
      ...members.filter(member => member.pendingEditor),
      ...members.filter(member => member.privileges === 'review'),
      ...members.filter(member => member.pendingReviewer),
      ...members.filter(
        member =>
          !member.pendingEditor &&
          !member.pendingReviewer &&
          !['readAndWrite', 'review'].includes(member.privileges)
      ),
    ]
  }, [members])

  return (
    <>
      {canManageAccess ? <SendInvites /> : <SendInvitesNotice />}
      <ErrorNotification error={error} />
      <ShareModalPeople
        setScreen={setScreen}
        canManageAccess={canManageAccess}
        sortedMembers={sortedMembers}
        invites={invites}
        hasTrackChangesFeature={Boolean(features.trackChanges)}
      />
      {isSaas && !recaptchaDisabled?.invite && <RecaptchaConditions />}
    </>
  )
}

type ShareModalPeopleProps = {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
  canManageAccess: boolean
  sortedMembers: ProjectMember[]
  invites?: ProjectMember[]
  hasTrackChangesFeature: boolean
}

// Non-managers only see the people list, without the access settings
function ShareModalPeople({
  setScreen,
  canManageAccess,
  sortedMembers,
  invites,
  hasTrackChangesFeature,
}: ShareModalPeopleProps) {
  const invitedPeople = (
    <InvitedPeople
      sortedMembers={sortedMembers}
      invites={invites}
      hasTrackChangesFeature={hasTrackChangesFeature}
    />
  )

  if (!canManageAccess) {
    return invitedPeople
  }

  return <ProjectAccess setScreen={setScreen}>{invitedPeople}</ProjectAccess>
}
