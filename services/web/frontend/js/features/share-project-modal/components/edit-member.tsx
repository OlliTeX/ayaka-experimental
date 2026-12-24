import { useState, useEffect } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { useShareProjectContext } from './share-project-modal'
import TransferOwnershipModal from './transfer-ownership-modal'
import { removeMemberFromProject, updateMember } from '../utils/api'
import { useProjectContext } from '@/shared/context/project-context'
import { canOfferReviewerRole } from '@/features/share-project-modal/utils/reviewer-role'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'
import { sendMB } from '@/infrastructure/event-tracking'
import type { ProjectMember } from '@/shared/context/types/project-metadata'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'
import { linkSharingEnforcementDate } from '../utils/link-sharing'
import OLButton from '@/shared/components/ol/ol-button'
import MaterialIcon from '@/shared/components/material-icon'
import MemberAvatar from '@/features/share-project-modal/components/member-avatar'
import { useUserContext } from '@/shared/context/user-context'
import { upgradePlan } from '@/main/account-upgrade'
import ShareProjectModalRow from '@/features/share-project-modal/components/share-project-modal-row'
import {
  OLDropdown,
  OLDropdownDivider,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'
import DropdownMenuItem from '@/shared/components/dropdown/dropdown-menu-item'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import {
  countManagingEditors,
  getNamedMembers,
  isBelowWorkspaceDefaultPrivilege,
  isMemberBelowWorkspacePrivilege,
} from '@/features/share-project-modal/utils/members'
import ManagingEditorLabel from '@/features/share-project-modal/components/managing-editor-label'
import BelowDefaultInfoIcon, {
  belowDefaultDescriptionId,
} from '@/features/share-project-modal/components/below-default-info-icon'
import classnames from 'classnames'

type PermissionsOption = PermissionsLevel | 'managingEditor' | 'removeAccess'

const EDIT_OPTIONS: string[] = ['managingEditor', 'readAndWrite', 'review']

function memberOption(
  member: ProjectMember,
  isManagingEditorEnabled: boolean
): PermissionsOption {
  return isManagingEditorEnabled &&
    member.managingEditor &&
    member.privileges === 'readAndWrite'
    ? 'managingEditor'
    : member.privileges
}

type EditMemberProps = {
  member: ProjectMember
  hasBeenDowngraded: boolean
  isReviewerOnFreeProject?: boolean
}

export default function EditMember({
  member,
  hasBeenDowngraded,
  isReviewerOnFreeProject,
}: EditMemberProps) {
  const isManagingEditorEnabled = useFeatureFlag('workspace-managing-editor')
  const currentOption = memberOption(member, isManagingEditorEnabled)
  const { canAddCollaborators, hasExceededCollaboratorLimit, limit } =
    useCollaboratorSlots()
  const [privileges, setPrivileges] = useState<PermissionsOption>(currentOption)
  const [confirmingOwnershipTransfer, setConfirmingOwnershipTransfer] =
    useState(false)
  const [privilegeChangePending, setPrivilegeChangePending] = useState(false)
  const { t } = useTranslation()

  // update the local state if the member's privileges change externally
  useEffect(() => {
    setPrivileges(currentOption)
  }, [currentOption])

  const { monitorRequest, setSuccessActionMessage } = useShareProjectContext()
  const { projectId, project, updateProject, features } = useProjectContext()
  const { members, invites, workspace } = project || {}
  const user = useUserContext()
  const hasWorkspaceAccess = Boolean(workspace && member.hasWorkspaceAccess)
  const isOnlyManagingEditor =
    isManagingEditorEnabled &&
    currentOption === 'managingEditor' &&
    countManagingEditors(project?.owner, members) === 1

  // Immediately commit this change if it's lower impact (eg. editor > viewer)
  // but show a confirmation button for removing access
  function handlePrivilegeChange(newPrivileges: PermissionsOption) {
    // check hasBeenDowngraded since in that case setting a different privilege is a new action
    if (newPrivileges === currentOption && !hasBeenDowngraded) {
      setPrivileges(currentOption)
      setPrivilegeChangePending(false)
      return
    }

    sendMB('collaborator-role-change', {
      previousMode: currentOption,
      newMode: newPrivileges,
      ownerId: user.id,
      // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
      sharingUpdates: true,
    })

    setPrivileges(newPrivileges)
    if (newPrivileges !== 'removeAccess') {
      commitPrivilegeChange(newPrivileges)
    } else {
      setPrivilegeChangePending(true)
    }
  }

  function shouldWarnMember() {
    return hasExceededCollaboratorLimit && EDIT_OPTIONS.includes(privileges)
  }

  function commitPrivilegeChange(newPrivileges: PermissionsOption) {
    setPrivileges(newPrivileges)
    setPrivilegeChangePending(false)

    if (newPrivileges === 'owner') {
      setConfirmingOwnershipTransfer(true)
    } else if (newPrivileges === 'removeAccess') {
      monitorRequest(() => removeMemberFromProject(projectId, member)).then(
        () => {
          const updatedMembers =
            hasWorkspaceAccess && workspace
              ? (members || []).map(
                  (existing): ProjectMember =>
                    existing === member
                      ? {
                          ...existing,
                          privileges: workspace.privilegeLevel,
                          source: 'workspace',
                          pendingEditor: undefined,
                          pendingReviewer: undefined,
                          managingEditor: undefined,
                        }
                      : existing
                )
              : members?.filter(existing => existing !== member) || []
          updateProject({
            members: updatedMembers,
          })
          sendMB('collaborator-removed', {
            project_id: projectId,
            current_collaborators_amount:
              getNamedMembers(updatedMembers).length,
            current_invites_amount: invites?.length || 0,
            // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
            sharingUpdates: true,
          })
        }
      )
    } else if (
      newPrivileges === 'managingEditor' ||
      newPrivileges === 'readAndWrite' ||
      newPrivileges === 'review' ||
      newPrivileges === 'readOnly'
    ) {
      const managingEditor = newPrivileges === 'managingEditor'
      const privilegeLevel = managingEditor ? 'readAndWrite' : newPrivileges
      monitorRequest(() =>
        updateMember(
          projectId,
          member,
          managingEditor
            ? { privilegeLevel, managingEditor: true }
            : { privilegeLevel }
        )
      ).then(() => {
        updateProject({
          members:
            members?.map(
              (item): ProjectMember =>
                item._id === member._id
                  ? {
                      ...item,
                      privileges: privilegeLevel,
                      managingEditor: managingEditor || undefined,
                    }
                  : item
            ) || [],
        })
        setSuccessActionMessage(t('access_updated'))
      })
    }
  }

  if (confirmingOwnershipTransfer) {
    return (
      <TransferOwnershipModal
        member={member}
        cancel={() => {
          setConfirmingOwnershipTransfer(false)
          setPrivileges(currentOption)
        }}
      />
    )
  }

  const confirmRemoval = privileges !== currentOption && privilegeChangePending

  const getDropdownLabel = () => {
    if (hasBeenDowngraded) {
      return t('select_access_level')
    }
    switch (privileges) {
      case 'owner':
        return t('make_owner')
      case 'managingEditor':
        return t('managing_editor')
      case 'readAndWrite':
        return t('editor')
      case 'review':
        return t('reviewer')
      case 'readOnly':
        return t('viewer')
      case 'removeAccess':
        return t('remove_access')
      default:
        return t('remove_access')
    }
  }

  const isBelowWorkspaceDefault = (privilege: PermissionsOption) =>
    isMemberBelowWorkspacePrivilege(privilege, member, workspace)

  const belowDefaultId = (privilege: PermissionsOption) =>
    `below-default-${member._id}-${privilege}`

  const getTrailingIcon = (privilege: PermissionsOption) => {
    if (privileges === privilege) {
      return 'check'
    }
    if (isBelowWorkspaceDefault(privilege)) {
      return (
        <BelowDefaultInfoIcon
          id={belowDefaultId(privilege)}
          belowProjectLevel={
            !isBelowWorkspaceDefaultPrivilege(privilege, workspace)
          }
        />
      )
    }
    return undefined
  }

  const getDescribedBy = (privilege: PermissionsOption) =>
    privileges !== privilege && isBelowWorkspaceDefault(privilege)
      ? belowDefaultDescriptionId(belowDefaultId(privilege))
      : undefined

  const isWorkspaceProject = Boolean(workspace)

  const getRemoveAccessDescription = () => {
    if (!hasWorkspaceAccess || !workspace) {
      return undefined
    }
    if (workspace.name) {
      return t('they_will_still_have_access_via_x', {
        groupName: workspace.name,
      })
    }
    return t('they_will_still_have_access_via_your_group')
  }

  const removeAccessDescription = getRemoveAccessDescription()

  const getPrivilegeSubtitle = (privilege: PermissionsOption) => {
    if (
      EDIT_OPTIONS.includes(privilege) &&
      ((hasBeenDowngraded && !confirmRemoval) ||
        (!canAddCollaborators && !EDIT_OPTIONS.includes(privileges)))
    ) {
      return t('limited_to_n_collaborators_per_project', {
        count: limit,
      })
    }

    if (!isManagingEditorEnabled) {
      return
    }

    if (privilege === 'readOnly') {
      return t('can_view_this_project')
    } else if (privilege === 'review') {
      return t('can_view_comment_and_suggest_on_this_project')
    } else if (privilege === 'readAndWrite') {
      return t('can_edit_and_comment_on_this_project')
    } else if (privilege === 'managingEditor') {
      return t('can_do_everything_editors_can')
    }
  }

  const isPrivilegeDisabled = (privilege: PermissionsOption) => {
    if (isBelowWorkspaceDefault(privilege)) {
      return true
    }
    return (
      !canAddCollaborators &&
      EDIT_OPTIONS.includes(privilege) &&
      ((hasBeenDowngraded && !confirmRemoval) ||
        !EDIT_OPTIONS.includes(privileges))
    )
  }

  return (
    <ShareProjectModalRow>
      <div className="d-inline-flex align-items-center h5 m-0 gap-2">
        <MemberAvatar user={member} />
        <div className="px-2">
          {member.email}
          {member.pendingEditor && (
            <div className="small fw-normal project-member-warning">
              {t('view_only_downgraded')}
            </div>
          )}
          {member.pendingReviewer && (
            <div className="small fw-normal project-member-warning">
              {t('view_only_reviewer_downgraded')}
            </div>
          )}
          {shouldWarnMember() && (
            <div className="small fw-normal project-member-warning">
              {t('will_lose_edit_access_on_date', {
                date: linkSharingEnforcementDate,
              })}
            </div>
          )}
          {isReviewerOnFreeProject && (
            <div className="small fw-normal">
              <Trans
                i18nKey="comment_only_upgrade_to_enable_track_changes"
                components={[
                  // eslint-disable-next-line react/jsx-key
                  <OLButton
                    variant="link"
                    className="btn-inline-link"
                    onClick={() =>
                      upgradePlan('track-changes', {
                        paywallType: 'track-changes',
                      })
                    }
                  />,
                ]}
              />
            </div>
          )}
        </div>
      </div>
      <div className="text-end">
        {isOnlyManagingEditor ? (
          <ManagingEditorLabel isOnlyManagingEditor />
        ) : (
          <OLDropdown
            align="end"
            onSelect={(eventKey: PermissionsOption) => {
              if (eventKey) {
                handlePrivilegeChange(eventKey)
              }
            }}
          >
            <div className="d-flex align-items-center gap-2">
              {hasBeenDowngraded && !confirmRemoval && (
                <MaterialIcon
                  type="warning"
                  unfilled
                  className="project-member-warning"
                />
              )}
              <OLDropdownToggle
                variant="ghost"
                className="d-flex align-items-center gap-2 no-default-caret"
              >
                {getDropdownLabel()}
                <MaterialIcon type="keyboard_arrow_down" />
              </OLDropdownToggle>
            </div>
            <OLDropdownMenu
              popperConfig={{ strategy: 'fixed' }}
              renderOnMount
              className={classnames({
                'dropdown-menu-privileges': isManagingEditorEnabled,
              })}
            >
              {!isWorkspaceProject && (
                <DropdownMenuItem
                  as="button"
                  eventKey="owner"
                  leadingIcon={<MaterialIcon type="person_edit" unfilled />}
                  active={privileges === 'owner'}
                  trailingIcon={privileges === 'owner' ? 'check' : undefined}
                >
                  {t('make_owner')}
                </DropdownMenuItem>
              )}
              {isManagingEditorEnabled && hasWorkspaceAccess && (
                <DropdownMenuItem
                  as="button"
                  eventKey="managingEditor"
                  leadingIcon={<MaterialIcon type="person_shield" unfilled />}
                  active={privileges === 'managingEditor'}
                  trailingIcon={
                    privileges === 'managingEditor' ? 'check' : undefined
                  }
                  disabled={isPrivilegeDisabled('managingEditor')}
                  description={getPrivilegeSubtitle('managingEditor')}
                >
                  {t('managing_editor')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                as="button"
                eventKey="readAndWrite"
                leadingIcon={<MaterialIcon type="edit" unfilled />}
                active={privileges === 'readAndWrite'}
                trailingIcon={getTrailingIcon('readAndWrite')}
                aria-describedby={getDescribedBy('readAndWrite')}
                disabled={isPrivilegeDisabled('readAndWrite')}
                description={getPrivilegeSubtitle('readAndWrite')}
              >
                {t('editor')}
              </DropdownMenuItem>
              {features.trackChangesVisible &&
                canOfferReviewerRole(currentOption) && (
                  <DropdownMenuItem
                    as="button"
                    eventKey="review"
                    leadingIcon={<MaterialIcon type="mode_comment" unfilled />}
                    active={privileges === 'review'}
                    trailingIcon={getTrailingIcon('review')}
                    aria-describedby={getDescribedBy('review')}
                    disabled={isPrivilegeDisabled('review')}
                    description={getPrivilegeSubtitle('review')}
                  >
                    {t('reviewer')}
                  </DropdownMenuItem>
                )}
              <DropdownMenuItem
                as="button"
                eventKey="readOnly"
                leadingIcon={<MaterialIcon type="visibility" unfilled />}
                active={privileges === 'readOnly'}
                trailingIcon={getTrailingIcon('readOnly')}
                aria-describedby={getDescribedBy('readOnly')}
                disabled={isPrivilegeDisabled('readOnly')}
                description={getPrivilegeSubtitle('readOnly')}
              >
                {t('viewer')}
              </DropdownMenuItem>
              {isManagingEditorEnabled && <OLDropdownDivider />}
              <DropdownMenuItem
                as="button"
                eventKey="removeAccess"
                variant="danger"
                leadingIcon={<MaterialIcon type="block" unfilled />}
                active={privileges === 'removeAccess'}
                trailingIcon={
                  privileges === 'removeAccess' ? 'check' : undefined
                }
                description={removeAccessDescription}
              >
                {t('remove_access')}
              </DropdownMenuItem>
            </OLDropdownMenu>
          </OLDropdown>
        )}
        {confirmRemoval && (
          <form
            onSubmit={e => {
              e.preventDefault()
              if (privilegeChangePending) {
                commitPrivilegeChange(privileges)
              }
            }}
          >
            <ChangePrivilegesActions
              handleReset={() => setPrivileges(currentOption)}
            />
          </form>
        )}
      </div>
    </ShareProjectModalRow>
  )
}

type ChangePrivilegesActionsProps = {
  handleReset: React.ComponentProps<typeof OLButton>['onClick']
}

function ChangePrivilegesActions({
  handleReset,
}: ChangePrivilegesActionsProps) {
  const { t } = useTranslation()

  return (
    <div className="text-center d-flex gap-1 me-3 mt-2 justify-content-end">
      <OLButton
        type="button"
        size="sm"
        variant="secondary"
        onClick={handleReset}
      >
        {t('cancel')}
      </OLButton>

      <OLButton type="submit" size="sm" variant="primary">
        {t('confirm')}
      </OLButton>
    </div>
  )
}
