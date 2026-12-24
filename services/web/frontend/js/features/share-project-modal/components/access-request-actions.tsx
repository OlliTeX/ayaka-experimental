import { useTranslation } from 'react-i18next'
import OLButtonGroup from '@/shared/components/ol/ol-button-group'
import OLIconButton from '@/shared/components/ol/ol-icon-button'

type AccessRequestActionsProps = {
  onAccept: () => void
  onDecline: () => void
  disabled?: boolean
  acceptDisabled?: boolean
  declineDisabled?: boolean
  // Says who or what the buttons act on, e.g. the row's email and request
  describedById: string
}

export default function AccessRequestActions({
  onAccept,
  onDecline,
  disabled = false,
  acceptDisabled = false,
  declineDisabled = false,
  describedById,
}: AccessRequestActionsProps) {
  const { t } = useTranslation()

  return (
    <OLButtonGroup>
      <OLIconButton
        icon="block"
        variant="secondary"
        size="sm"
        className="access-request-decline"
        accessibilityLabel={t('decline')}
        aria-describedby={describedById}
        onClick={onDecline}
        disabled={disabled || declineDisabled}
      />
      <OLIconButton
        icon="check"
        variant="secondary"
        size="sm"
        className="access-request-accept"
        accessibilityLabel={t('accept')}
        aria-describedby={describedById}
        onClick={onAccept}
        disabled={disabled || acceptDisabled}
      />
    </OLButtonGroup>
  )
}
