import { useTranslation } from 'react-i18next'
import { useEditorContext } from '@/shared/context/editor-context'
import Notification from '@/shared/components/notification'

function SendInvitesNotice() {
  const { isPendingEditor } = useEditorContext()
  const { t } = useTranslation()

  return (
    <div>
      {isPendingEditor && (
        <div className="notification-list">
          <Notification
            isActionBelowContent
            type="info"
            title={t('youve_lost_collaboration_access')}
            content={
              <div>
                <p>{t('this_project_already_has_maximum_collaborators')}</p>
                <p>
                  {t(
                    'please_ask_the_project_owner_to_upgrade_more_collaborators'
                  )}
                </p>
              </div>
            }
          />
        </div>
      )}
      <div className="notification-list">
        <Notification type="info" content={t('to_change_access_permissions')} />
      </div>
    </div>
  )
}

export default SendInvitesNotice
