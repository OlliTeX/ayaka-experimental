import { ComponentProps } from 'react'
import {
  OLModal,
  OLModalBody,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import PaywallContent, { PaywallContentProps } from './paywall-content'

type PaywallModalProps = PaywallContentProps & {
  title: string
  show: boolean
  onHide: () => void
} & Pick<ComponentProps<typeof OLModal>, 'onExited' | 'restoreFocus'>

export default function PaywallModal({
  title,
  illustration,
  headline,
  features,
  cta,
  onHide,
  ...modalProps
}: PaywallModalProps) {
  return (
    <OLModal
      size="sm"
      className="paywall-modal"
      onHide={onHide}
      {...modalProps}
    >
      <OLModalHeader>
        <OLModalTitle>{title}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <PaywallContent
          illustration={illustration}
          headline={headline}
          features={features}
          cta={cta}
        />
      </OLModalBody>
    </OLModal>
  )
}
