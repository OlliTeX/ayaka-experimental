import { useTranslation } from 'react-i18next'
import Notification from '@/shared/components/notification'
import { useUserContext } from '@/shared/context/user-context'
import { useEditorContext } from '@/shared/context/editor-context'
import StartFreeTrialButton from '@/shared/components/start-free-trial-button'
import UpgradePlanButton from './upgrade-plan-button'
import addMoreEditorsImage from '../images/add-more-editors.svg'

export default function CollaboratorsLimitUpgrade() {
  const { t } = useTranslation()
  const user = useUserContext()
  const { isProjectOwner } = useEditorContext()

  const upgradeButton = user.allowedFreeTrial ? (
    <StartFreeTrialButton
      buttonProps={{ variant: 'premium' }}
      source="project-sharing"
      variant="limit"
    >
      {t('upgrade_now')}
    </StartFreeTrialButton>
  ) : (
    <UpgradePlanButton buttonProps={{ variant: 'premium' }} variant="limit">
      {t('upgrade_now')}
    </UpgradePlanButton>
  )

  return (
    <div className="invite-warning">
      <Notification
        type="info"
        customIcon={<img src={addMoreEditorsImage} alt="" aria-hidden="true" />}
        title={t('add_more_collaborators')}
        content={
          <p>
            {isProjectOwner
              ? t('upgrade_to_add_more_collaborators_and_more')
              : t('please_ask_the_project_owner_to_upgrade_more_collaborators')}
          </p>
        }
        isActionBelowContent
        action={isProjectOwner ? upgradeButton : undefined}
      />
    </div>
  )
}
