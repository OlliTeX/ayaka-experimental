import { useMemo, useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMultipleSelection } from 'downshift'
import { Select } from '@/shared/components/select'
import ClickableElementEnhancer from '@/shared/components/clickable-element-enhancer'
import OLButton from '@/shared/components/ol/ol-button'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'
import { useProjectContext } from '@/shared/context/project-context'
import { canOfferReviewerRole } from '@/features/share-project-modal/utils/reviewer-role'
import {
  resendInvite,
  sendInviteParams,
  useSendInvite,
} from '@/features/share-project-modal/utils/api'
import { ContactItem } from '@/features/share-project-modal/components/select-collaborators'
import { useShareProjectContext } from '@/features/share-project-modal/components/share-project-modal'
import useIsMounted from '@/shared/hooks/use-is-mounted'
import { sendMB } from '@/infrastructure/event-tracking'
import MaterialIcon, {
  AvailableUnfilledIcon,
} from '@/shared/components/material-icon'
import { isValidEmail } from '@/shared/utils/email'
import { isSharingPolicyEnabled } from '@/features/share-project-modal/utils/sharing-policy'

type AddCollaboratorsSelectProps = {
  readOnly?: boolean
  multipleSelectionProps: ReturnType<typeof useMultipleSelection<ContactItem>>
  currentMemberEmails: string[]
  inputValue?: string
  onInviteSuccess?: () => void
  hasErrors?: boolean
  // resolves to false when the group sharing policy refuses any of the emails
  waitForInviteeChecks?: (emails: string[]) => Promise<boolean>
}

function AddCollaboratorsSelect({
  readOnly,
  multipleSelectionProps,
  currentMemberEmails,
  inputValue,
  onInviteSuccess,
  hasErrors,
  waitForInviteeChecks,
}: AddCollaboratorsSelectProps) {
  const { t } = useTranslation()
  const { features } = useProjectContext()
  const [privileges, setPrivileges] = useState<PermissionsLevel>('readAndWrite')

  const isMounted = useIsMounted()

  const { setError } = useShareProjectContext()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const { projectId, project, updateProject } = useProjectContext()
  const sendInviteHook = useSendInvite()
  const { members, invites } = project || {}

  const privilegeOptions = useMemo(() => {
    const options: {
      key: PermissionsLevel
      label: string
      description?: string | null
      icon: AvailableUnfilledIcon
    }[] = [
      {
        key: 'readAndWrite',
        label: t('editor'),
        icon: 'edit',
      },
    ]

    if (features.trackChangesVisible && canOfferReviewerRole()) {
      options.push({
        key: 'review',
        label: t('reviewer'),
        description: !features.trackChanges
          ? t('comment_only_upgrade_for_track_changes')
          : null,
        icon: 'mode_comment',
      })
    }

    options.push({
      key: 'readOnly',
      label: t('viewer'),
      icon: 'visibility',
    })

    return options
  }, [features.trackChanges, features.trackChangesVisible, t])

  const { reset, selectedItems } = multipleSelectionProps

  useEffect(() => {
    if (readOnly && privileges !== 'readOnly') {
      setPrivileges('readOnly')
    }
  }, [privileges, readOnly])

  const handleSubmit = useCallback(async () => {
    if (!selectedItems.length) {
      return
    }

    setError(undefined)
    setIsSubmitting(true)

    // An email typed just before clicking is only committed on blur, so its
    // check can still be in flight. Refused emails keep their chips and errors.
    if (waitForInviteeChecks) {
      const allowed = await waitForInviteeChecks(
        selectedItems.map(contact =>
          contact.type === 'user' ? contact.email : contact.display
        )
      )
      if (!allowed || !isMounted.current) {
        setIsSubmitting(false)
        return
      }
    }

    // reset the selected items
    reset()

    let hasError = false
    let hasInvited = false

    for (const contact of selectedItems) {
      // unmounting means can't add any more collaborators
      if (!isMounted.current) {
        break
      }

      const email = contact.type === 'user' ? contact.email : contact.display
      const normalisedEmail = email.toLowerCase()

      if (currentMemberEmails.includes(normalisedEmail)) {
        continue
      }

      let data

      try {
        const invite = invites?.find(invite => invite.email === normalisedEmail)

        if (invite) {
          data = await resendInvite(projectId, invite)
        } else {
          data = await sendInviteHook.run(
            ...sendInviteParams(projectId, email, privileges)
          )
        }

        const role = data?.invite?.privileges
        const membersAndInvites = (members || []).concat(invites || [])
        const previousEditorsAmount = membersAndInvites.filter(
          member => member.privileges === 'readAndWrite'
        ).length
        const previousReviewersAmount = membersAndInvites.filter(
          member => member.privileges === 'review'
        ).length
        const previousViewersAmount = membersAndInvites.filter(
          member => member.privileges === 'readOnly'
        ).length

        sendMB('collaborator-invited', {
          project_id: projectId,
          // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
          sharingUpdates: true,
          // invitation is only populated on successful invite, meaning that for paywall and other cases this will be null
          successful_invite: !!data.invite,
          users_updated: !!(data.users || data.user),
          current_collaborators_amount: members?.length || 0,
          current_invites_amount: invites?.length || 0,
          role,
          previousEditorsAmount,
          previousReviewersAmount,
          previousViewersAmount,
          newEditorsAmount:
            role === 'readAndWrite'
              ? previousEditorsAmount + 1
              : previousEditorsAmount,
          newReviewersAmount:
            role === 'review'
              ? previousReviewersAmount + 1
              : previousReviewersAmount,
          newViewersAmount:
            role === 'readOnly'
              ? previousViewersAmount + 1
              : previousViewersAmount,
        })
      } catch (error: any) {
        hasError = true
        setIsSubmitting(false)
        setError(
          error.data?.errorReason ||
            (error.response?.status === 429
              ? 'too_many_requests'
              : 'generic_something_went_wrong')
        )
        break
      }

      if (data.error) {
        hasError = true
        setError(data.error)
        setIsSubmitting(false)
      } else if (data.invite) {
        hasInvited = true
        updateProject({
          invites: invites?.concat(data.invite) || [data.invite],
        })
      } else if (data.users) {
        hasInvited = true
        updateProject({
          members: members?.concat(data.users) || data.users,
        })
      } else if (data.user) {
        hasInvited = true
        updateProject({
          members: members?.concat(data.user) || [data.user],
        })
      } else if (!('invite' in data)) {
        // a successful resend returns an empty body (no `invite` field)
        hasInvited = true
      } else {
        hasError = true
        setError('generic_something_went_wrong')
        setIsSubmitting(false)
      }

      // wait for a short time, so canAddCollaborators has time to update with new collaborator information
      await new Promise(resolve => setTimeout(resolve, 100))
    }

    setIsSubmitting(false)

    if (!hasError && hasInvited) {
      onInviteSuccess?.()
    }
  }, [
    currentMemberEmails,
    invites,
    isMounted,
    members,
    onInviteSuccess,
    privileges,
    projectId,
    reset,
    selectedItems,
    sendInviteHook,
    setError,
    updateProject,
    waitForInviteeChecks,
  ])

  const canInvite =
    !hasErrors &&
    ((inputValue &&
      isValidEmail(inputValue) &&
      !currentMemberEmails.includes(inputValue.toLowerCase())) ||
      selectedItems.length > 0)

  // With sharing policies, only once the input looks like the start of an
  // email address: an '@' followed by at least one letter or digit
  const showPermissionsSelect = isSharingPolicyEnabled()
    ? /@[\p{L}\p{N}]/u.test(inputValue ?? '') ||
      canInvite ||
      selectedItems.length > 0
    : Boolean(inputValue) || selectedItems.length > 0

  const permissionComponent = (
    <Select
      dataTestId="add-collaborator-select"
      items={privilegeOptions}
      itemToKey={item => item.key}
      itemToString={item => item?.label || ''}
      itemToSubtitle={item => item?.description || ''}
      itemToDisabled={item => !!(readOnly && item?.key !== 'readOnly')}
      itemToLeadingIcon={item =>
        item && <MaterialIcon type={item.icon} unfilled />
      }
      selected={privilegeOptions.find(option => option.key === privileges)}
      onSelectedItemChanged={item => {
        if (item) {
          setPrivileges(item.key)
        }
      }}
      selectedIcon
      size="lg"
    />
  )

  return (
    <>
      {showPermissionsSelect && permissionComponent}
      <ClickableElementEnhancer
        as={OLButton}
        onClick={handleSubmit}
        variant="primary"
        size="lg"
        disabled={!canInvite}
        isLoading={isSubmitting}
      >
        {t('invite')}
      </ClickableElementEnhancer>
      {sendInviteHook.renderRecaptcha()}
    </>
  )
}

export default AddCollaboratorsSelect
