import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import { FetchError } from '@/infrastructure/fetch-json'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import AccessRequestsLimitNotification from '@/features/share-project-modal/components/access-requests-limit-notification'
import MaterialIcon from '@/shared/components/material-icon'
import DropdownMenuItem from '@/shared/components/dropdown/dropdown-menu-item'
import {
  OLDropdown,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import OLSpinner from '@/shared/components/ol/ol-spinner'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import AccessRequestActions from './access-request-actions'
import { useProjectContext } from '@/shared/context/project-context'
import useCollaboratorSlots, {
  needsNewSlot,
} from '@/features/share-project-modal/hooks/use-collaborator-slots'
import { useShareProjectContext } from './share-project-modal'
import { canOfferReviewerRole } from '@/features/share-project-modal/utils/reviewer-role'
import { isBelowWorkspacePrivilege } from '@/features/share-project-modal/utils/members'
import {
  declineAccessRequest,
  grantAccessRequest,
} from '@/features/share-project-modal/utils/api'
import type {
  EditAccessRequest,
  GrantedPrivilegeLevel,
  RequestedPrivilegeLevel,
} from '@/shared/context/types/project-metadata'
import type { UserId } from '../../../../../types/user'
import type { ShareModalScreen } from './share-project-modal-content'

export type AccessRequestSelection = {
  selectedRequestIds: Set<UserId>
  setSelectedRequestIds: React.Dispatch<React.SetStateAction<Set<UserId>>>
}

export default function AccessRequests({
  setScreen,
  selectedRequestIds,
  setSelectedRequestIds,
}: AccessRequestSelection & {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
}) {
  const { t } = useTranslation()
  const { projectId, project, updateProject } = useProjectContext()
  const { inFlight, monitorRequest, setSuccessActionMessage } =
    useShareProjectContext()
  const editAccessRequests = useMemo(
    () => project?.editAccessRequests ?? [],
    [project]
  )

  if (editAccessRequests.length === 0) {
    return (
      <>
        <h3 className="h4 fw-normal mt-3 mb-2 pt-1">{t('access_requests')}</h3>
        <p>{t('no_pending_access_requests')}</p>
      </>
    )
  }

  return (
    <fieldset
      className={classNames('access-requests', {
        'has-selection': selectedRequestIds.size > 0,
      })}
    >
      <legend className="h4 fw-normal mt-3 mb-2 pt-1">
        {t('access_requests_count', { count: editAccessRequests.length })}
      </legend>
      <AccessRequestsLimitNotification />
      {editAccessRequests.map(request => (
        <AccessRequestRow
          key={request._id}
          request={request}
          selected={selectedRequestIds.has(request._id)}
          onSelectedChange={selected =>
            setSelectedRequestIds(ids => {
              const next = new Set(ids)
              if (selected) {
                next.add(request._id)
              } else {
                next.delete(request._id)
              }
              return next
            })
          }
          bulkInFlight={inFlight && selectedRequestIds.size > 0}
          onActed={actedUserId => {
            const remaining = editAccessRequests.filter(
              r => r._id !== actedUserId
            )
            updateProject({ editAccessRequests: remaining })
            if (remaining.length === 0) {
              setScreen('project-access')
            }
          }}
          projectId={projectId}
          monitorRequest={monitorRequest}
          setSuccessActionMessage={setSuccessActionMessage}
        />
      ))}
    </fieldset>
  )
}

function AccessRequestRow({
  request,
  selected,
  onSelectedChange,
  bulkInFlight,
  onActed,
  projectId,
  monitorRequest,
  setSuccessActionMessage,
}: {
  request: EditAccessRequest
  selected: boolean
  onSelectedChange: (selected: boolean) => void
  bulkInFlight: boolean
  onActed: (userId: string) => void
  projectId: string
  monitorRequest: ReturnType<typeof useShareProjectContext>['monitorRequest']
  setSuccessActionMessage: (msg: string) => void
}) {
  const { t } = useTranslation()
  const { canAddCollaborators } = useCollaboratorSlots()
  const { project } = useProjectContext()
  const rowId = useId()
  const emailId = `${rowId}-email`
  const detailsId = `${rowId}-details`
  const rowTextId = `${emailId} ${detailsId}`
  // Built with static t() calls so the keys are extracted (never t(dynamicKey)).
  const currentPrivilegeLabels: Record<
    EditAccessRequest['currentPrivilegeLevel'],
    string
  > = {
    readAndWrite: t('editor'),
    review: t('reviewer'),
    readOnly: t('viewer'),
    notInvited: t('no_access_yet'),
  }
  const requestedPrivilegeLabels: Record<RequestedPrivilegeLevel, string> = {
    readAndWrite: t('requests_editor_access'),
    review: t('requests_reviewer_access'),
  }
  const allGrantOptions: {
    level: GrantedPrivilegeLevel
    label: string
    icon: React.ReactElement
  }[] = [
    {
      level: 'readAndWrite',
      label: t('editor'),
      icon: <MaterialIcon type="edit" unfilled />,
    },
    {
      level: 'review',
      label: t('reviewer'),
      icon: <MaterialIcon type="mode_comment" unfilled />,
    },
    {
      level: 'readOnly',
      label: t('viewer'),
      icon: <MaterialIcon type="visibility" unfilled />,
    },
  ]
  // TODO(history-ot reviewers): temporary while reviewing doesn't work on
  // projects whose file tree is in history. Delete this and use
  // allGrantOptions once it does.
  const grantOptionsWithoutReviewer: {
    level: GrantedPrivilegeLevel
    label: string
    icon: React.ReactElement
  }[] = [
    {
      level: 'readAndWrite',
      label: t('editor'),
      icon: <MaterialIcon type="edit" unfilled />,
    },
    {
      level: 'readOnly',
      label: t('viewer'),
      icon: <MaterialIcon type="visibility" unfilled />,
    },
  ]
  const grantOptions = canOfferReviewerRole(request.privilegeLevel)
    ? allGrantOptions
    : grantOptionsWithoutReviewer
  const currentLevel = request.currentPrivilegeLevel
  const [inflight, setInflight] = useState(false)

  const limitReached = needsNewSlot(request) && !canAddCollaborators
  // The grant route refuses levels below what the workspace already gives
  const isBelowWorkspace = (level: GrantedPrivilegeLevel) => {
    const workspace = project?.workspace
    if (!workspace || !request.hasWorkspaceAccess) {
      return false
    }
    return isBelowWorkspacePrivilege(level, workspace)
  }
  // Workspace access isn't a named level, so it doesn't count as current
  // access for slots or the menu, but it is what the requester has today
  const workspaceLevel = request.hasWorkspaceAccess
    ? project?.workspace?.privilegeLevel
    : undefined
  let shownCurrentLevel = currentLevel
  if (
    workspaceLevel &&
    (currentLevel === 'notInvited' || isBelowWorkspace(currentLevel))
  ) {
    shownCurrentLevel = workspaceLevel
  }
  const canGrantViewer =
    currentLevel !== 'readOnly' && !isBelowWorkspace('readOnly')
  let limitReason: string | undefined
  if (limitReached && !canGrantViewer) {
    limitReason = t('collaborator_limit_reached_you_can_only_decline')
  }
  if (limitReached && canGrantViewer) {
    limitReason = t('collaborator_limit_reached_change_access_to_viewer')
  }

  const isSlotBlocked = (level: GrantedPrivilegeLevel) =>
    limitReached && level !== 'readOnly'
  const isLevelDisabled = (level: GrantedPrivilegeLevel) =>
    isSlotBlocked(level) || isBelowWorkspace(level)
  const optionDescription = (level: GrantedPrivilegeLevel) => {
    let description: string | undefined
    if (isSlotBlocked(level)) {
      description = t('collaborator_limit_reached')
    }
    if (!isSlotBlocked(level) && level === currentLevel) {
      description = t('current_access')
    }
    return description
  }
  // At the limit the requested level can't be granted, so the tick shows
  // what they have now instead
  const tickedLevel = limitReached ? currentLevel : request.privilegeLevel

  const { setError } = useShareProjectContext()

  // The request can no longer be acted on: 409 means it was already granted or
  // declined elsewhere, 404 that the requester is no longer on the project.
  // Drop the row and say so; a 404 has no
  // errorReason, so set the message here rather than via monitorRequest.
  const handleActionError = useCallback(
    (error: unknown) => {
      const status =
        error instanceof FetchError ? error.response?.status : undefined
      if (status === 409 || status === 404) {
        setError('access_request_already_handled')
        onActed(request._id)
      } else {
        setInflight(false)
      }
    },
    [onActed, request._id, setError]
  )

  const handleDecline = useCallback(() => {
    setInflight(true)
    // The notify toggle was removed for now; always notify the requester of
    // the outcome.
    monitorRequest(() =>
      declineAccessRequest(projectId, request._id, true, 'share-modal')
    )
      .then(() => {
        setSuccessActionMessage(t('access_request_declined'))
        onActed(request._id)
      })
      .catch(error => handleActionError(error))
  }, [
    handleActionError,
    monitorRequest,
    onActed,
    projectId,
    request._id,
    setSuccessActionMessage,
    t,
  ])

  const handleGrant = useCallback(
    (privilegeLevel: GrantedPrivilegeLevel) => {
      setInflight(true)
      monitorRequest(() =>
        grantAccessRequest(
          projectId,
          request._id,
          privilegeLevel,
          true,
          'share-modal'
        )
      )
        .then(() => {
          setSuccessActionMessage(t('access_granted'))
          onActed(request._id)
        })
        .catch(error => handleActionError(error))
    },
    [
      handleActionError,
      monitorRequest,
      onActed,
      projectId,
      request._id,
      setSuccessActionMessage,
      t,
    ]
  )

  // Picking another level grants it straight away, even for a selected row,
  // which then drops out of the selection. The requested level is what
  // Accept grants, and the current one changes nothing.
  const handleSelectLevel = (level: GrantedPrivilegeLevel) => {
    if (
      level === request.privilegeLevel ||
      level === currentLevel ||
      isLevelDisabled(level)
    ) {
      return
    }
    handleGrant(level)
  }

  const busy = inflight || bulkInFlight
  // Selected rows are accepted from the bulk bar instead
  const actionsDisabled = busy || selected

  const toggle = (
    <OLDropdownToggle
      variant="ghost"
      size="sm"
      disabled={busy}
      aria-describedby={rowTextId}
      className={classNames(
        'd-flex align-items-center gap-2 no-default-caret',
        { 'access-request-role-limit': limitReached }
      )}
    >
      {limitReached && <MaterialIcon type="warning" unfilled />}
      {currentPrivilegeLabels[request.privilegeLevel]}
      <MaterialIcon type="keyboard_arrow_down" />
    </OLDropdownToggle>
  )

  return (
    <ShareProjectModalRow>
      <div className="access-request-row d-flex align-items-center gap-3 w-100">
        {inflight ? (
          <OLSpinner size="sm" />
        ) : (
          <span className="access-request-row-select">
            <MaterialIcon
              type="person"
              unfilled
              className="access-request-row-icon"
            />
            <OLFormCheckbox
              id={`${rowId}-select`}
              checked={selected}
              onChange={event => onSelectedChange(event.target.checked)}
              disabled={bulkInFlight}
              aria-labelledby={emailId}
              aria-describedby={detailsId}
            />
          </span>
        )}
        <div className="flex-grow-1 text-break">
          <div id={emailId}>{request.email}</div>
          <div id={detailsId} className="small fw-bold">
            {currentPrivilegeLabels[shownCurrentLevel]} ·{' '}
            {requestedPrivilegeLabels[request.privilegeLevel]}
          </div>
        </div>
        <OLDropdown
          align="end"
          onSelect={(eventKey: GrantedPrivilegeLevel | null) =>
            eventKey && handleSelectLevel(eventKey)
          }
        >
          {limitReason ? (
            <OLTooltip id={`${rowId}-limit`} description={limitReason}>
              {toggle}
            </OLTooltip>
          ) : (
            toggle
          )}
          <OLDropdownMenu popperConfig={{ strategy: 'fixed' }} renderOnMount>
            {grantOptions.map(({ level, label, icon }) => (
              <DropdownMenuItem
                key={level}
                as="button"
                eventKey={level}
                disabled={isLevelDisabled(level)}
                description={optionDescription(level)}
                leadingIcon={icon}
                active={level === tickedLevel}
                trailingIcon={level === tickedLevel ? 'check' : undefined}
              >
                {label}
              </DropdownMenuItem>
            ))}
          </OLDropdownMenu>
        </OLDropdown>
        <AccessRequestActions
          onAccept={() => handleGrant(request.privilegeLevel)}
          onDecline={handleDecline}
          disabled={actionsDisabled}
          acceptDisabled={limitReached}
          describedById={rowTextId}
        />
      </div>
    </ShareProjectModalRow>
  )
}
