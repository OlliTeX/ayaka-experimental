import { useEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import DropdownMenuItem from '@/shared/components/dropdown/dropdown-menu-item'
import {
  OLDropdown,
  OLDropdownDivider,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import DropdownListItem from '@/shared/components/dropdown/dropdown-list-item'
import LinkSharing, {
  TurnOnLinkSharing,
} from '@/features/share-project-modal/components/link-sharing'
import Notification from '@/shared/components/notification'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import { useEditorContext } from '@/shared/context/editor-context'
import { useProjectContext } from '@/shared/context/project-context'
import { canOfferReviewerRole } from '@/features/share-project-modal/utils/reviewer-role'
import type { ShareModalScreen } from '@/features/share-project-modal/components/share-project-modal-content'
import {
  SharingLinkData,
  SharingLinkPrivileges,
  setPublicAccessLevel,
  updateSharingLink,
} from '../utils/api'
import RemoveSharingLinksModal from '@/features/share-project-modal/components/remove-sharing-links-modal'
import SharingLinkPrivilegesToggle from '@/features/share-project-modal/components/sharing-link-privileges-toggle'
import {
  ProjectAccessType,
  useShareProjectContext,
} from '@/features/share-project-modal/components/share-project-modal'
import { ExcludeStrict } from '@ol-types/utils'
import getMeta from '@/utils/meta'
import { sendMB } from '@/infrastructure/event-tracking'
import { debugConsole } from '@/utils/debugging'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'
import useTutorial from '@/shared/hooks/promotions/use-tutorial'
import LinkSharingTour, {
  LinkSharingTourCloseReason,
  LinkSharingTourStep,
} from '@/features/share-project-modal/components/link-sharing-tour'
import {
  getLinkSharingPolicy,
  isLinkAccessAllowed,
} from '@/features/share-project-modal/utils/sharing-policy'

type ProjectAccessProps = {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
  children: React.ReactNode
}

export type PendingAccessType = ExcludeStrict<
  ProjectAccessType,
  'legacyLinkSharing'
>

type LinkPrivilegeLevel = ExcludeStrict<SharingLinkPrivileges, false>

type LinkSharingTourState = {
  access: PendingAccessType
  trigger: 'nudge' | 'access-select'
  step: number
}

const isLinkAccess = (access: ProjectAccessType) =>
  access === 'anyoneWithTheLink' || access.startsWith('anyoneInXyzWithTheLink')

const ORDERED_LINK_PRIVILEGES: LinkPrivilegeLevel[] = [
  'readOnly',
  'review',
  'readAndWrite',
]

const isPrivilegeUpgrade = (
  current: SharingLinkPrivileges | undefined,
  next: LinkPrivilegeLevel
) =>
  !current ||
  ORDERED_LINK_PRIVILEGES.indexOf(next) >
    ORDERED_LINK_PRIVILEGES.indexOf(current)

function ProjectAccess({ setScreen, children }: ProjectAccessProps) {
  const { t } = useTranslation()
  const [pendingAccess, setPendingAccess] = useState<PendingAccessType | null>(
    null
  )
  const [controlsHighlighted, setControlsHighlighted] = useState(false)
  const [tour, setTour] = useState<LinkSharingTourState | null>(null)
  const spotlightRowRef = useRef<HTMLDivElement>(null)
  const accessToggleRef = useRef<HTMLButtonElement>(null)
  const privilegesToggleRef = useRef<HTMLButtonElement>(null)
  const canManageAccess = useCanManageAccess()
  const { isProjectOwner } = useEditorContext()
  const { activeProfessionalGroupSubscriptions } = getMeta('ol-user')
  // When the new reusable-link feature is off, the modal only offers the
  // legacy token-based link ("Via sharing links") alongside "Only invited
  // people", both driven directly by the project's publicAccessLevel.
  const linkSharingEnabled =
    getMeta('ol-capabilities')?.includes('link-sharing')

  const {
    copySharingLinkButtonRef,
    inFlight,
    monitorRequest,
    setSuccessActionMessage,
    projectAccess,
    setProjectAccess,
    sharingLinkData,
    setSharingLinkData,
  } = useShareProjectContext()
  const { projectId, project } = useProjectContext()
  const { linkSlotsLeft } = useCollaboratorSlots()
  const { checkCompletion, completeTutorial } = useTutorial(
    'share-modal-link-sharing-tour',
    { project_id: projectId }
  )
  const tourAvailable = !checkCompletion()
  const accessRequestCount = canManageAccess
    ? (project?.editAccessRequests?.length ?? 0)
    : 0

  const privileges = sharingLinkData?.privileges

  // The owner's group sharing policy disables the audiences it does not allow.
  // A project already on one keeps its link, but nobody new can join and its
  // privileges can only be lowered.
  const { isGroupLinkAllowed, anyoneLinkAllowed } = getLinkSharingPolicy()
  const accessAllowedByPolicy = isLinkAccessAllowed(projectAccess)

  // Invited collaborators already fill the plan: the link can grant view only.
  const invitedFillLimit = linkSlotsLeft === 0
  const linkGrantsEdit =
    privileges === 'readAndWrite' || privileges === 'review'
  // The server flag covers the overflow case, which needs a link-member count
  // the client does not have; `invitedFillLimit` keeps the all-view-only case
  // reactive without a refetch.
  const linkMembersDowngraded =
    Boolean(sharingLinkData?.downgraded) || invitedFillLimit
  const linkViewOnlyMessage = invitedFillLimit
    ? t('link_sharing_all_members_view_only')
    : t('link_sharing_some_members_view_only')

  const handleAccessChange = (
    newAccess: PendingAccessType,
    newPrivileges?: LinkPrivilegeLevel,
    onSuccess?: () => void
  ) => {
    setPendingAccess(null)

    let reqBody: Pick<SharingLinkData, 'privileges' | 'subscriptionId'>
    if (newAccess === 'onlyInvitedPeople') {
      reqBody = { privileges: false }
    } else if (newAccess.startsWith('anyoneInXyzWithTheLink')) {
      const newSubscriptionId = newAccess.split('.')[1]
      reqBody = {
        privileges: newPrivileges || privileges || 'readOnly',
        subscriptionId: newSubscriptionId,
      }
    } else if (newAccess === 'anyoneWithTheLink') {
      reqBody = { privileges: newPrivileges || privileges || 'readOnly' }
    } else {
      return
    }

    return monitorRequest(async () => {
      const data = await updateSharingLink(projectId, reqBody)

      if (projectAccess === 'legacyLinkSharing') {
        await setPublicAccessLevel(projectId, 'private')
      }

      return data
    })
      .then(data => {
        setSharingLinkData(data)
        setProjectAccess(newAccess)
        setSuccessActionMessage(t('access_updated'))
        if (newAccess === 'onlyInvitedPeople') {
          setControlsHighlighted(false)
        }
        onSuccess?.()
        sendMB('sharing-link-set-permissions', {
          project_id: projectId,
          access_level: newAccess.split('.')[0],
          ...reqBody,
        })
        return true
      })
      .catch(error => {
        debugConsole.error(error)
        return false
      })
  }

  const resetForLostGroup = useRef(false)
  const linkSubscriptionId = sharingLinkData?.subscriptionId
  const ownerLostGroup =
    isProjectOwner &&
    Boolean(linkSubscriptionId) &&
    Array.isArray(activeProfessionalGroupSubscriptions) &&
    !activeProfessionalGroupSubscriptions.some(
      sub => sub._id === linkSubscriptionId
    )

  // Persist the switch so rejoining the group cannot revive the link.
  useEffect(() => {
    if (!ownerLostGroup || resetForLostGroup.current) {
      return
    }
    resetForLostGroup.current = true
    handleAccessChange('onlyInvitedPeople')?.then(ok => {
      resetForLostGroup.current = ok
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerLostGroup])

  const onTurnOnLinkSharing = () => {
    sendMB('link-sharing-nudge-click', { project_id: projectId })
    handleAccessChange('anyoneWithTheLink', 'readOnly', () => {
      if (tourAvailable) {
        setTour({ access: 'anyoneWithTheLink', trigger: 'nudge', step: 0 })
      } else {
        setControlsHighlighted(true)
        accessToggleRef.current?.focus()
      }
    })
  }

  useEffect(() => {
    if (!controlsHighlighted) {
      return
    }
    const controls = [
      accessToggleRef.current,
      privilegesToggleRef.current,
      copySharingLinkButtonRef.current,
    ]
    for (const control of controls) {
      control?.classList.add('link-sharing-highlight')
    }
    return () => {
      for (const control of controls) {
        control?.classList.remove('link-sharing-highlight')
      }
    }
  }, [controlsHighlighted, privileges, copySharingLinkButtonRef])

  const copyLinkTourStep: LinkSharingTourStep = {
    target: copySharingLinkButtonRef,
    spotlight: copySharingLinkButtonRef,
    placement: 'top-start',
    title: t('copy_the_link_to_share_it'),
    body: (
      <Trans
        i18nKey="select_copy_sharing_link_then_send_it_to_your_collaborators"
        components={[<strong key="copy-sharing-link" />]}
      />
    ),
  }

  const allTourSteps: LinkSharingTourStep[] = [
    {
      target: accessToggleRef,
      spotlight: spotlightRowRef,
      placement: 'bottom-start',
      title: t('link_sharing_has_moved'),
      body: (
        <Trans
          i18nKey="choose_who_can_open_this_project_with_a_link"
          components={[<strong key="only-invited-people" />]}
        />
      ),
    },
    {
      target: privilegesToggleRef,
      spotlight: spotlightRowRef,
      placement: 'bottom-end',
      title: t('set_link_permissions'),
      body: t('let_people_with_the_link_view_review_or_edit_this_project'),
    },
    copyLinkTourStep,
  ]

  const tourSteps =
    tour?.trigger === 'access-select' ? allTourSteps.slice(1) : allTourSteps

  const onTourClose = (reason: LinkSharingTourCloseReason) => {
    const tourEventData = {
      trigger: tour?.trigger,
      outcome: reason,
      step: (tour?.step ?? 0) + 1,
    }
    if (reason === 'complete') {
      completeTutorial({
        event: 'link-sharing-tour',
        action: 'complete',
        ...tourEventData,
      })
    } else {
      sendMB('link-sharing-tour', { project_id: projectId, ...tourEventData })
    }
    setTour(null)
  }

  const startAccessSelectTour = (access: PendingAccessType) =>
    tourAvailable
      ? () => setTour({ access, trigger: 'access-select', step: 0 })
      : undefined

  const onAccessSelect = (eventKey: ProjectAccessType) => {
    if (eventKey === projectAccess) {
      return
    }
    // Backs the options disabled by the group sharing policy.
    if (!isLinkAccessAllowed(eventKey)) {
      return
    }
    if (
      projectAccess === 'legacyLinkSharing' &&
      eventKey !== 'legacyLinkSharing'
    ) {
      // Legacy link sharing: show confirmation first
      setPendingAccess(eventKey as PendingAccessType)
    } else {
      // Non-legacy: fire request directly
      const access = eventKey as PendingAccessType
      handleAccessChange(
        access,
        undefined,
        isLinkAccess(access) && access !== projectAccess
          ? startAccessSelectTour(access)
          : undefined
      )
    }
  }

  const onPrivilegesChange = (eventKey: LinkPrivilegeLevel) => {
    if (eventKey === privileges) {
      return
    }
    // Backs the disabled editor/reviewer options.
    if (invitedFillLimit && eventKey !== 'readOnly') {
      return
    }
    if (!accessAllowedByPolicy && isPrivilegeUpgrade(privileges, eventKey)) {
      return
    }
    monitorRequest(() =>
      updateSharingLink(projectId, {
        privileges: eventKey,
        subscriptionId: sharingLinkData?.subscriptionId,
      })
    )
      .then(data => {
        setSharingLinkData(data)
        setSuccessActionMessage(t('access_updated'))
        sendMB('sharing-link-set-permissions', {
          project_id: projectId,
          access_level: projectAccess?.split('.')[0],
          privileges: eventKey,
          subscriptionId: data.subscriptionId,
        })
      })
      .catch(debugConsole.error)
  }

  const getGroupLinkText = (id?: string) => {
    const subscription = activeProfessionalGroupSubscriptions?.find(
      sub => sub._id === id
    )
    if (subscription?.teamName) {
      return t('anyone_in_x_with_the_link', {
        groupName: subscription.teamName,
      })
    }
    return t('anyone_in_your_group_with_the_link')
  }

  const getPrivilegeDisabledReason = (level: LinkPrivilegeLevel) => {
    if (!accessAllowedByPolicy && isPrivilegeUpgrade(privileges, level)) {
      return t('not_allowed_by_your_group_sharing_settings')
    }
    if (invitedFillLimit && level !== 'readOnly') {
      return t('collaborator_limit_reached')
    }
  }

  const renderPrivilegeItems = (
    selected: SharingLinkPrivileges | undefined
  ) => (
    <>
      <DropdownMenuItem
        as="button"
        eventKey="readAndWrite"
        disabled={Boolean(getPrivilegeDisabledReason('readAndWrite'))}
        description={getPrivilegeDisabledReason('readAndWrite')}
        leadingIcon={<MaterialIcon type="edit" unfilled />}
        active={selected === 'readAndWrite'}
        trailingIcon={selected === 'readAndWrite' ? 'check' : undefined}
      >
        {t('editor')}
      </DropdownMenuItem>
      {canOfferReviewerRole(selected) && (
        <DropdownMenuItem
          as="button"
          eventKey="review"
          disabled={Boolean(getPrivilegeDisabledReason('review'))}
          description={getPrivilegeDisabledReason('review')}
          leadingIcon={<MaterialIcon type="mode_comment" unfilled />}
          active={selected === 'review'}
          trailingIcon={selected === 'review' ? 'check' : undefined}
        >
          {t('reviewer')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        as="button"
        eventKey="readOnly"
        leadingIcon={<MaterialIcon type="visibility" unfilled />}
        active={selected === 'readOnly'}
        trailingIcon={selected === 'readOnly' ? 'check' : undefined}
      >
        {t('viewer')}
      </DropdownMenuItem>
    </>
  )

  const getProjectAccessDropdownToggleText = () => {
    if (!projectAccess) return ''
    const [accessType, subscriptionId] = projectAccess.split('.')
    switch (accessType) {
      case 'legacyLinkSharing':
        return t('via_sharing_links_legacy')
      case 'onlyInvitedPeople':
        return t('only_invited_people')
      case 'anyoneInXyzWithTheLink':
        return getGroupLinkText(subscriptionId)
      case 'anyoneWithTheLink':
        return t('anyone_with_the_link')
      default:
        return ''
    }
  }

  const renderAccessDropdown = () => (
    <ShareProjectModalRow ref={spotlightRowRef}>
      <div className="d-inline-flex align-items-center h5 m-0">
        {projectAccess === 'legacyLinkSharing' && <MaterialIcon type="link" />}
        {projectAccess === 'onlyInvitedPeople' && (
          <MaterialIcon type="lock" unfilled />
        )}
        {projectAccess?.startsWith('anyoneInXyzWithTheLink') && (
          <MaterialIcon type="domain" unfilled />
        )}
        {projectAccess === 'anyoneWithTheLink' && (
          <MaterialIcon type="globe" unfilled />
        )}
        <OLDropdown onSelect={onAccessSelect}>
          <OLDropdownToggle
            ref={accessToggleRef}
            variant="ghost"
            className="d-flex align-items-center gap-2 no-default-caret"
          >
            {getProjectAccessDropdownToggleText()}
            <MaterialIcon type="keyboard_arrow_down" />
          </OLDropdownToggle>
          <OLDropdownMenu>
            {projectAccess === 'legacyLinkSharing' && (
              <>
                <DropdownListItem className="d-flex align-items-center">
                  <OLDropdownItem
                    as="button"
                    eventKey="legacyLinkSharing"
                    leadingIcon={<MaterialIcon type="link" />}
                    trailingIcon="check"
                    active
                  >
                    {t('via_sharing_links_legacy')}
                  </OLDropdownItem>
                </DropdownListItem>
                <OLDropdownDivider />
              </>
            )}
            <DropdownListItem className="d-flex align-items-center">
              <OLDropdownItem
                as="button"
                eventKey="onlyInvitedPeople"
                leadingIcon={<MaterialIcon type="lock" unfilled />}
                trailingIcon={
                  projectAccess === 'onlyInvitedPeople' ? 'check' : undefined
                }
                active={projectAccess === 'onlyInvitedPeople'}
              >
                {t('only_invited_people')}
              </OLDropdownItem>
            </DropdownListItem>
            <>
              {activeProfessionalGroupSubscriptions &&
                activeProfessionalGroupSubscriptions.map(subscription => (
                  <DropdownListItem
                    className="d-flex align-items-center"
                    key={subscription._id}
                  >
                    <OLDropdownItem
                      as="button"
                      eventKey={`anyoneInXyzWithTheLink.${subscription._id}`}
                      leadingIcon={<MaterialIcon type="domain" unfilled />}
                      disabled={!isGroupLinkAllowed(subscription._id)}
                      description={
                        isGroupLinkAllowed(subscription._id)
                          ? undefined
                          : t('not_allowed_by_your_group_sharing_settings')
                      }
                      trailingIcon={
                        projectAccess ===
                        `anyoneInXyzWithTheLink.${subscription._id}`
                          ? 'check'
                          : undefined
                      }
                      active={
                        projectAccess ===
                        `anyoneInXyzWithTheLink.${subscription._id}`
                      }
                    >
                      {t('anyone_in_x_with_the_link', {
                        groupName: subscription.teamName || 'your group',
                      })}
                    </OLDropdownItem>
                  </DropdownListItem>
                ))}
              <DropdownListItem className="d-flex align-items-center gap-2">
                <OLDropdownItem
                  as="button"
                  eventKey="anyoneWithTheLink"
                  leadingIcon={<MaterialIcon type="globe" unfilled />}
                  disabled={!anyoneLinkAllowed}
                  description={
                    anyoneLinkAllowed
                      ? undefined
                      : t('not_allowed_by_your_group_sharing_settings')
                  }
                  trailingIcon={
                    projectAccess === 'anyoneWithTheLink' ? 'check' : undefined
                  }
                  active={projectAccess === 'anyoneWithTheLink'}
                >
                  {t('anyone_with_the_link')}
                </OLDropdownItem>
              </DropdownListItem>
            </>
          </OLDropdownMenu>
        </OLDropdown>
      </div>
      {projectAccess !== 'legacyLinkSharing' && privileges && (
        <div className="d-inline-flex align-items-center">
          <OLDropdown align="end" onSelect={onPrivilegesChange}>
            <SharingLinkPrivilegesToggle
              ref={privilegesToggleRef}
              privileges={privileges}
              linkMembersOverLimit={linkGrantsEdit && linkMembersDowngraded}
              linkViewOnlyMessage={linkViewOnlyMessage}
            />
            <OLDropdownMenu>{renderPrivilegeItems(privileges)}</OLDropdownMenu>
          </OLDropdown>
        </div>
      )}
    </ShareProjectModalRow>
  )

  return (
    <>
      {linkSharingEnabled &&
        anyoneLinkAllowed &&
        projectAccess === 'onlyInvitedPeople' && (
          <TurnOnLinkSharing
            onTurnOn={onTurnOnLinkSharing}
            disabled={inFlight}
          />
        )}
      {accessRequestCount > 0 && (
        <Notification
          type="info"
          className="mt-3"
          content={t('n_people_requested_access', {
            count: accessRequestCount,
          })}
          action={
            <OLButton
              variant="secondary"
              size="sm"
              onClick={() => setScreen('access-requests')}
            >
              {t('review')}
            </OLButton>
          }
        />
      )}
      {children}
      {projectAccess && (
        <section aria-labelledby="sharing-link-heading">
          <h3 id="sharing-link-heading" className="h4 fw-normal mt-3 mb-2 pt-1">
            {t('sharing_link')}
          </h3>
          {renderAccessDropdown()}
        </section>
      )}
      {!accessAllowedByPolicy && (
        <Notification
          type="warning"
          className="mt-2"
          content={t('group_sharing_settings_no_longer_allow_new_people_link')}
        />
      )}
      {tour && (
        <LinkSharingTour
          returnFocusRef={copySharingLinkButtonRef}
          steps={tourSteps}
          step={tour.step}
          onNext={() =>
            setTour(
              current => current && { ...current, step: current.step + 1 }
            )
          }
          onClose={onTourClose}
        />
      )}
      {pendingAccess && (
        <RemoveSharingLinksModal
          pendingAccess={pendingAccess}
          onCancel={() => setPendingAccess(null)}
          onConfirm={() => handleAccessChange(pendingAccess)}
        />
      )}

      {canManageAccess && <LinkSharing />}
    </>
  )
}

export default ProjectAccess
