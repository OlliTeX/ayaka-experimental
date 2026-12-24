import Notification from '@/shared/components/notification'
import { useTranslation } from 'react-i18next'
import { ShareProjectContextValue } from '@/features/share-project-modal/components/share-project-modal'

function ErrorMessage({ error }: Pick<ShareProjectContextValue, 'error'>) {
  const { t } = useTranslation()
  switch (error) {
    case 'cannot_invite_non_user':
      return <>{t('cannot_invite_non_user')}</>

    case 'cannot_verify_user_not_robot':
      return <>{t('cannot_verify_user_not_robot')}</>

    case 'cannot_invite_self':
      return <>{t('cannot_invite_self')}</>

    case 'invalid_email':
      return <>{t('invalid_email')}</>

    case 'too_many_requests':
      return <>{t('too_many_requests')}</>

    case 'invite_expired':
      return <>{t('invite_expired')}</>

    case 'invite_resend_limit_hit':
      return <>{t('invite_resend_limit_hit')}</>

    case 'access_request_already_handled':
      return <>{t('access_request_already_handled')}</>

    case 'some_access_requests_already_handled':
      return <>{t('some_access_requests_already_handled')}</>

    case 'edit_collaborator_limit_reached':
      return <>{t('project_collaborator_limit_reached')}</>

    case 'group_access_license_required':
      return <>{t('group_access_license_required')}</>

    case 'invitee_not_in_group':
      return <>{t('invitee_not_in_group')}</>

    case 'sharing_policy':
      return <>{t('not_allowed_by_your_group_sharing_settings')}</>

    default:
      return <>{t('generic_something_went_wrong')}</>
  }
}

export default ErrorMessage

export function ErrorNotification({
  error,
  className,
}: Pick<ShareProjectContextValue, 'error'> & { className?: string }) {
  if (!error) {
    return null
  }

  return (
    <div className="notification-list">
      <Notification
        type="error"
        content={<ErrorMessage error={error} />}
        className={className}
      />
    </div>
  )
}
