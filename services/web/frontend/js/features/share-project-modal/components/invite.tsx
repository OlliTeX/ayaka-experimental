import { useCallback } from 'react'
import { useShareProjectContext } from './share-project-modal'
import { useTranslation } from 'react-i18next'
import MemberPrivileges from './member-privileges'
import { resendInvite, revokeInvite } from '../utils/api'
import { useProjectContext } from '@/shared/context/project-context'
import { sendMB } from '@/infrastructure/event-tracking'
import OLBadge from '@/shared/components/ol/ol-badge'
import DropdownMenuItem from '@/shared/components/dropdown/dropdown-menu-item'
import {
  OLDropdown,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import MaterialIcon from '@/shared/components/material-icon'
import MemberAvatar from '@/features/share-project-modal/components/member-avatar'
import { ProjectMember } from '@/shared/context/types/project-metadata'

export default function Invite({
  invite,
  canManageAccess,
}: {
  invite: ProjectMember
  canManageAccess: boolean
}) {
  const { t } = useTranslation()

  return (
    <ShareProjectModalRow>
      <div className="d-inline-flex align-items-center h5 m-0 gap-2">
        <MemberAvatar />
        <div className="px-2">{invite.email}</div>
        <OLBadge bg="light" className="pending-invite-badge">
          {t('pending_invite')}
        </OLBadge>
      </div>
      {canManageAccess ? (
        <OLDropdown align="end" onSelect={() => {}}>
          <OLDropdownToggle
            variant="ghost"
            className="d-flex align-items-center gap-2 no-default-caret"
          >
            <MemberPrivileges privileges={invite.privileges} />
            <MaterialIcon type="keyboard_arrow_down" />
          </OLDropdownToggle>
          <OLDropdownMenu popperConfig={{ strategy: 'fixed' }} renderOnMount>
            <ResendInvite invite={invite} />
            <RevokeInvite invite={invite} />
          </OLDropdownMenu>
        </OLDropdown>
      ) : (
        <div className="h5 m-0 px-4 fw-semibold">
          <div className="form-control-plaintext border-0">
            <MemberPrivileges privileges={invite.privileges} />
          </div>
        </div>
      )}
    </ShareProjectModalRow>
  )
}

function ResendInvite({ invite }: { invite: ProjectMember }) {
  const { t } = useTranslation()
  const { monitorRequest, setError, inFlight, setSuccessActionMessage } =
    useShareProjectContext()
  const { projectId } = useProjectContext()

  // const buttonRef = useRef(null)
  //
  const handleClick = useCallback(
    () =>
      monitorRequest(() => resendInvite(projectId, invite))
        .then(() => setSuccessActionMessage(t('invite_resent')))
        .catch(error => {
          if (error?.response?.status === 404) {
            setError('invite_expired')
          }
          if (error?.response?.status === 429) {
            setError('invite_resend_limit_hit')
          }
        })
        .finally(() => {
          // NOTE: disabled as react-bootstrap v0.33.1 isn't forwarding the ref to the `button`
          // if (buttonRef.current) {
          //   buttonRef.current.blur()
          // }
          if (document.activeElement) {
            ;(document.activeElement as HTMLElement).blur()
          }
        }),
    [invite, monitorRequest, projectId, setError, setSuccessActionMessage, t]
  )

  return (
    <DropdownMenuItem
      as="button"
      leadingIcon={<MaterialIcon type="mail" unfilled />}
      onClick={handleClick}
      disabled={inFlight}
    >
      {t('resend_invite')}
    </DropdownMenuItem>
  )
}

function RevokeInvite({ invite }: { invite: ProjectMember }) {
  const { t } = useTranslation()
  const { monitorRequest, setSuccessActionMessage } = useShareProjectContext()
  const { projectId, project, updateProject } = useProjectContext()
  const { invites, members } = project || {}

  function handleClick(event: React.MouseEvent) {
    event.preventDefault()

    monitorRequest(() => revokeInvite(projectId, invite)).then(() => {
      const updatedInvites =
        invites?.filter(existing => existing !== invite) || []
      updateProject({
        invites: updatedInvites,
      })
      sendMB('collaborator-invite-revoked', {
        project_id: projectId,
        current_invites_amount: updatedInvites.length,
        current_collaborators_amount: members?.length || 0,
        // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
        sharingUpdates: true,
      })
      setSuccessActionMessage(t('invite_revoked'))
    })
  }

  return (
    <DropdownMenuItem
      as="button"
      leadingIcon={<MaterialIcon type="block" unfilled />}
      variant="danger"
      onClick={handleClick}
    >
      {t('revoke_invite')}
    </DropdownMenuItem>
  )
}
