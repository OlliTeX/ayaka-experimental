import { useTranslation } from 'react-i18next'
import StartFreeTrialButton from '@/shared/components/start-free-trial-button'
import type { Segmentation } from '@/infrastructure/event-tracking'
import { isSplitTestEnabled } from '@/utils/splitTestUtils'

export default function CompileTimeoutPaywallCard({
  segmentation,
  extraSearchParams,
}: {
  segmentation: Segmentation
  extraSearchParams: Record<string, string>
}) {
  const { t } = useTranslation()

  return (
    <div className="compile-timeout-paywall-card position-relative overflow-hidden w-100 p-4">
      <h2 className="h5 fw-bold mb-2">
        {t('your_project_needs_more_compile_time')}
      </h2>
      <p className="mb-3">
        {t('upgrade_to_paid_plan_for_faster_compiles_and_24x_compile_time')}
      </p>
      <StartFreeTrialButton
        source="compile-timeout"
        segmentation={segmentation}
        extraSearchParams={extraSearchParams}
        buttonProps={{ variant: 'primary' }}
      >
        {isSplitTestEnabled('compile-timeout-cta-trial-eligible')
          ? t('upgrade_now')
          : t('subscribe_now')}
      </StartFreeTrialButton>
    </div>
  )
}
