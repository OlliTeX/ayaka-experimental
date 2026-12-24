import { Trans, useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import { useUserContext } from '@/shared/context/user-context'
import StartFreeTrialButton from '@/shared/components/start-free-trial-button'
import UpgradePlanButton from './upgrade-plan-button'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'

// `used` only counts members who can edit now. Going over the limit moves
// every editor and reviewer to pending viewer, so a downgraded project reads
// as having free slots; show it as full, with the upgrade, whenever anyone is
// pending. Over the limit also reads as full rather than e.g. "3 of 1".
export default function AccessRequestsLimitNotification() {
  const { t } = useTranslation()
  const user = useUserContext()
  const { used, limit, isUnlimited, slotsLeft, haveAnyEditorsBeenDowngraded } =
    useCollaboratorSlots()

  if (isUnlimited) {
    return null
  }

  if (slotsLeft > 0 && !haveAnyEditorsBeenDowngraded) {
    return (
      <Notification
        type="info"
        content={
          <Trans
            i18nKey="x_of_n_collaborators_added"
            components={[<strong key="count" />]}
            count={limit}
            values={{ used }}
            shouldUnescape
            tOptions={{ interpolation: { escapeValue: true } }}
          />
        }
      />
    )
  }

  return (
    <Notification
      type="info"
      content={
        <Trans
          i18nKey="x_of_n_collaborators_added_at_limit"
          components={[<strong key="count" />]}
          count={limit}
          values={{ used: limit }}
          shouldUnescape
          tOptions={{ interpolation: { escapeValue: true } }}
        />
      }
      action={
        user.allowedFreeTrial ? (
          <StartFreeTrialButton
            buttonProps={{ variant: 'premium', size: 'sm' }}
            source="project-sharing"
            variant="access-requests"
          >
            {t('upgrade_now')}
          </StartFreeTrialButton>
        ) : (
          <UpgradePlanButton
            buttonProps={{ variant: 'premium', size: 'sm' }}
            variant="access-requests"
          >
            {t('upgrade_now')}
          </UpgradePlanButton>
        )
      }
    />
  )
}
