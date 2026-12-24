import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import useCollaboratorSlots from '@/features/share-project-modal/hooks/use-collaborator-slots'
import { useUserContext } from '@/shared/context/user-context'
import { useEditorContext } from '@/shared/context/editor-context'
import { sendMB } from '@/infrastructure/event-tracking'
import StartFreeTrialButton from '@/shared/components/start-free-trial-button'
import OLButton from '@/shared/components/ol/ol-button'
import UpgradePlanButton from './upgrade-plan-button'

type AccessLevelsChangedProps = {
  somePendingEditorsResolved: boolean
}
export default function AccessLevelsChanged({
  somePendingEditorsResolved,
}: AccessLevelsChangedProps) {
  const { t } = useTranslation()
  const { limit } = useCollaboratorSlots()
  const user = useUserContext()
  const { isProjectOwner } = useEditorContext()

  const ownerContent = somePendingEditorsResolved ? (
    <p>{t('your_project_exceeded_collaborator_limit')}</p>
  ) : (
    <p>
      {t('this_project_exceeded_collaborator_limit')}{' '}
      {t('you_can_select_or_invite_collaborator', {
        count: limit,
      })}
    </p>
  )

  return (
    <div className="add-collaborators-upgrade">
      <Notification
        isActionBelowContent
        type={somePendingEditorsResolved ? 'info' : 'warning'}
        title={
          somePendingEditorsResolved
            ? t('select_access_levels')
            : t('access_levels_changed')
        }
        content={
          isProjectOwner ? (
            ownerContent
          ) : (
            <p>
              {t('please_ask_the_project_owner_to_upgrade_more_collaborators')}
            </p>
          )
        }
        action={
          <div className="upgrade-actions">
            {isProjectOwner &&
              (user.allowedFreeTrial ? (
                <StartFreeTrialButton
                  buttonProps={{ variant: 'secondary', size: 'sm' }}
                  source="project-sharing"
                  variant="exceeds"
                >
                  {t('upgrade_now')}
                </StartFreeTrialButton>
              ) : (
                <UpgradePlanButton
                  buttonProps={{ variant: 'secondary', size: 'sm' }}
                  variant="exceeds"
                >
                  {t('upgrade_now')}
                </UpgradePlanButton>
              ))}
            <OLButton
              variant="link"
              size="sm"
              href="https://www.overleaf.com/blog/changes-to-project-sharing"
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                sendMB('paywall-info-click', {
                  'paywall-type': 'project-sharing',
                  content: 'blog',
                  variant: 'exceeds',
                  // NOTE: always true since the sharing-updates split test was removed; kept so analytics stays backwards compatible
                  sharingUpdates: true,
                })
              }}
            >
              {t('read_more')}
            </OLButton>
          </div>
        }
      />
    </div>
  )
}
