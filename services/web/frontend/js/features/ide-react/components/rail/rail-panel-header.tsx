import { useTranslation } from 'react-i18next'
import { useRailContext } from '@/features/ide-react/context/rail-context'
import OLIconButton from '@/shared/components/ol/ol-icon-button'
import React, { useCallback } from 'react'

export default function RailPanelHeader({
  title,
  actions,
  onClose,
}: {
  title: React.ReactNode
  actions?: React.ReactElement
  onClose?: () => void
}) {
  const { t } = useTranslation()
  const { handlePaneCollapse } = useRailContext()

  const handleClose = useCallback(() => {
    handlePaneCollapse()
    if (onClose) {
      onClose()
    }
  }, [handlePaneCollapse, onClose])

  return (
    <div className="rail-panel-header">
      <h4 className="rail-panel-title">{title}</h4>

      <div className="rail-panel-header-actions">
        {actions}
        <OLIconButton
          onClick={handleClose}
          className="rail-panel-header-button-subdued"
          icon="close"
          accessibilityLabel={t('close')}
          size="sm"
          tooltip={{ overlayProps: { placement: 'bottom' } }}
        />
      </div>
    </div>
  )
}
