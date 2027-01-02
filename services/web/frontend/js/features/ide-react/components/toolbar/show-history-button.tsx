import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import OLIconButton from '@/shared/components/ol/ol-icon-button'
import { useLayoutContext } from '@/shared/context/layout-context'
import { useCallback } from 'react'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'
import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'

export default function ShowHistoryButton() {
  const { t } = useTranslation()
  const { view, setView, restoreView } = useLayoutContext()
  const { sendEvent } = useEditorAnalytics()
  const isDisabledDueToNetworkStall = useIsNetworkStalled()

  const toggleHistoryOpen = useCallback(() => {
    const action = view === 'history' ? 'close' : 'open'
    sendEvent('navigation-clicked-history', { action })
    if (view === 'history') {
      restoreView()
    } else {
      setView('history')
    }
  }, [view, setView, sendEvent, restoreView])

  return (
    <>
      <div className="ide-redesign-toolbar-button-container d-none d-lg-flex">
        <OLButton
          className="ide-redesign-toolbar-button-subdued"
          leadingIcon="history"
          onClick={toggleHistoryOpen}
          disabled={isDisabledDueToNetworkStall}
          variant="ghost"
          size="sm"
        >
          {t('history')}
        </OLButton>
      </div>
      <div className="ide-redesign-toolbar-button-container d-lg-none">
        <OLIconButton
          icon="history"
          className="ide-redesign-toolbar-button-subdued ide-redesign-toolbar-button-icon"
          onClick={toggleHistoryOpen}
          accessibilityLabel={t('history')}
          disabled={isDisabledDueToNetworkStall}
          tooltip={{ overlayProps: { delay: 0, placement: 'bottom' } }}
        />
      </div>
    </>
  )
}
