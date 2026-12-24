import { useEffect } from 'react'
import { upgradePlan } from '@/main/account-upgrade'
import { sendMB } from '@/infrastructure/event-tracking'
import OLButton from '@/shared/components/ol/ol-button'

// The upgrade button for users who can't start a trial. Like
// StartFreeTrialButton, it sends paywall-prompt and paywall-click events.
export default function UpgradePlanButton({
  buttonProps,
  variant,
  children,
}: {
  buttonProps: React.ComponentProps<typeof OLButton>
  variant: string
  children: React.ReactNode
}) {
  useEffect(() => {
    sendMB('paywall-prompt', { 'paywall-type': 'project-sharing', variant })
  }, [variant])

  return (
    <OLButton
      {...buttonProps}
      onClick={() => {
        sendMB('paywall-click', { 'paywall-type': 'project-sharing', variant })
        upgradePlan('project-sharing', { paywallType: 'project-sharing' })
      }}
    >
      {children}
    </OLButton>
  )
}
