import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import OLButton from '@/shared/components/ol/ol-button'
import { GlobalToastGeneratorEntry } from '@/features/ide-react/components/global-toasts'
import { upgradePlan } from '@/main/account-upgrade'
import { sendMB } from '@/infrastructure/event-tracking'
import getMeta from '@/utils/meta'
import useIsNetworkStalled from '@/features/ide-react/hooks/use-is-network-stalled'
import { useUnsavedDocsContext } from '@/features/ide-react/context/unsaved-docs-context'
import { useFeatureFlag } from '@/shared/context/split-test-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import useTutorial from '@/shared/hooks/promotions/use-tutorial'
import { CONNECTION_RESTORED_TOAST_DELAY_MS } from '@/features/ide-react/components/connection-restored-toast'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'

// Used as both the toast key and the tutorial key
const INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY =
  'intermittent-connection-upgrade-prompt'
const PAYWALL_TYPE = 'offline-mode'
// Lets the "You're back online" toast finish hiding before this one shows
const SHOW_AFTER_RESTORED_TOAST_GAP_MS = 500

const IntermittentConnectionUpgradeToastContent = () => {
  const { t } = useTranslation()

  return (
    <div className="d-flex align-items-center gap-3">
      <div>
        <p className="mb-0">
          <b>{t('edit_offline_for_longer')}</b>
        </p>
        <span>{t('your_plan_limits_offline_editing_to_two_minutes')}</span>
      </div>
      <OLButton
        variant="secondary"
        size="sm"
        className="flex-shrink-0"
        onClick={() => {
          sendMB('paywall-click', { 'paywall-type': PAYWALL_TYPE })
          upgradePlan(PAYWALL_TYPE, { paywallType: PAYWALL_TYPE })
          dismissIntermittentConnectionUpgradeToast()
        }}
      >
        {t('upgrade_to_edit_offline')}
      </OLButton>
    </div>
  )
}

const generators: GlobalToastGeneratorEntry[] = [
  {
    key: INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY,
    generator: () => ({
      content: <IntermittentConnectionUpgradeToastContent />,
      type: 'info',
      isDismissible: true,
      onCloseButtonClick: () => {
        sendMB('paywall-dismiss', { 'paywall-type': PAYWALL_TYPE })
      },
    }),
  },
]

export default generators

const dismissIntermittentConnectionUpgradeToast = () => {
  window.dispatchEvent(
    new CustomEvent('ide:dismiss-toast', {
      detail: { handle: INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY },
    })
  )
}

const showIntermittentConnectionUpgradeToast = () => {
  window.dispatchEvent(
    new CustomEvent('ide:show-toast', {
      detail: {
        key: INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY,
        handle: INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY,
      },
    })
  )
}

/**
 * Shows an upgrade prompt to free users after their offline edits sync, at
 * most once per 24 hours.
 */
export function useIntermittentConnectionUpgradeToast() {
  const paywallEnabled = useFeatureFlag('intermittent-connection-paywall')
  const isOffline = useIsNetworkStalled()
  const { unsavedDocs } = useUnsavedDocsContext()
  const { eventEmitter } = useIdeReactContext()
  const { checkCompletion, completeTutorial } = useTutorial(
    INTERMITTENT_CONNECTION_UPGRADE_TOAST_KEY,
    { 'paywall-type': PAYWALL_TYPE }
  )
  const showTimerRef = useRef<number>()

  const user = getMeta('ol-user')
  const isFreeUser =
    Boolean(getMeta('ol-showUpgradePrompt')) && !user?.features?.offlineMode
  // Projects whose file tree is in history have their own offline-mode upgrade
  // prompt on reconnecting, which takes precedence over this one.
  const enabled = paywallEnabled && isFreeUser && !fileTreeIsInHistory()

  useEffect(() => {
    if (isOffline) {
      window.clearTimeout(showTimerRef.current)
      dismissIntermittentConnectionUpgradeToast()
    }
  }, [isOffline])

  // Shown after the "You're back online" toast, which is triggered by the same
  // event. Only shown if the user made edits while offline.
  const hasShownRef = useRef(false)
  useEffect(() => {
    if (!enabled) {
      return
    }

    const onSynced = () => {
      if (hasShownRef.current || unsavedDocs.size === 0 || checkCompletion()) {
        return
      }
      window.clearTimeout(showTimerRef.current)
      showTimerRef.current = window.setTimeout(() => {
        hasShownRef.current = true
        showIntermittentConnectionUpgradeToast()
        completeTutorial({ event: 'paywall-prompt', action: 'postpone' })
      }, CONNECTION_RESTORED_TOAST_DELAY_MS + SHOW_AFTER_RESTORED_TOAST_GAP_MS)
    }

    eventEmitter.on('ide:offlineChangesSynced', onSynced)
    return () => {
      eventEmitter.off('ide:offlineChangesSynced', onSynced)
    }
  }, [enabled, eventEmitter, unsavedDocs, checkCompletion, completeTutorial])

  useEffect(() => {
    return () => window.clearTimeout(showTimerRef.current)
  }, [])
}
