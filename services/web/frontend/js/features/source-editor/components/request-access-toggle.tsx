import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import OLButton from '@/shared/components/ol/ol-button'
import MaterialIcon from '@/shared/components/material-icon'
import RequestAccessModal from '@/features/ide-react/components/toolbar/request-access-modal'
import useRequestAccess from '@/features/ide-react/hooks/use-request-access'

export default function RequestAccessToggle({
  variant,
}: {
  variant: 'view-only' | 'comment-only'
}) {
  const { t } = useTranslation()
  const {
    hasRequested,
    requestedLabel,
    showModal,
    openModal,
    closeModal,
    handleRequested,
  } = useRequestAccess()

  return (
    <div className={classNames('request-access-toggle', variant)}>
      <span className="request-access-toggle-status">
        {variant === 'view-only' ? (
          <>
            <MaterialIcon type="visibility" />
            {t('view_only')}
          </>
        ) : (
          <>
            <MaterialIcon type="mode_comment" unfilled />
            {t('comment_only')}
          </>
        )}
      </span>
      <OLButton
        size="sm"
        variant="secondary"
        className="request-access-toggle-button"
        disabled={hasRequested}
        onClick={openModal}
      >
        {hasRequested ? requestedLabel : t('request_access')}
      </OLButton>
      <RequestAccessModal
        show={showModal}
        onSuccess={handleRequested}
        onCancel={closeModal}
      />
    </div>
  )
}
