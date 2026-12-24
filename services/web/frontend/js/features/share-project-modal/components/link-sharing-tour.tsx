import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { Placement } from 'react-bootstrap/types'
import OLOverlay from '@/shared/components/ol/ol-overlay'
import OLPopover from '@/shared/components/ol/ol-popover'
import OLButton from '@/shared/components/ol/ol-button'
import Close from '@/shared/components/close'
import FocusTrap from '@/shared/components/focus-trap'

export type LinkSharingTourStep = {
  target: React.RefObject<HTMLElement>
  spotlight: React.RefObject<HTMLElement>
  placement: Placement
  title: string
  body: React.ReactNode
}

export type LinkSharingTourCloseReason = 'complete' | 'dismiss'

type LinkSharingTourProps = {
  returnFocusRef: React.RefObject<HTMLElement>
  steps: LinkSharingTourStep[]
  step: number
  onNext: () => void
  onClose: (reason: LinkSharingTourCloseReason) => void
}

export default function LinkSharingTour({
  returnFocusRef,
  steps,
  step,
  onNext,
  onClose,
}: LinkSharingTourProps) {
  const { t } = useTranslation()
  const id = useId()
  const primaryButtonRef = useRef<HTMLButtonElement>(null)
  const modalContentRef = useRef<HTMLElement | null>(null)
  const [modalDialog, setModalDialog] = useState<HTMLElement | null>(null)
  const isLastStep = step === steps.length - 1
  const { target, spotlight, placement, title, body } = steps[step]
  const firstSpotlight = steps[0].spotlight

  useEffect(() => {
    const dialog = firstSpotlight.current?.closest<HTMLElement>('.modal-dialog')
    const content = dialog?.querySelector<HTMLElement>('.modal-content')
    if (!dialog || !content) {
      return
    }
    setModalDialog(dialog)
    modalContentRef.current = content
    content.inert = true
    return () => {
      content.inert = false
    }
  }, [firstSpotlight])

  useEffect(() => {
    const element = spotlight.current
    element?.classList.add('link-sharing-tour-spotlight')
    return () => element?.classList.remove('link-sharing-tour-spotlight')
  }, [spotlight])

  const close = (reason: LinkSharingTourCloseReason) => {
    if (modalContentRef.current) {
      modalContentRef.current.inert = false
    }
    onClose(reason)
  }

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        event.preventDefault()
        close('dismiss')
      }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  })

  if (!modalDialog) {
    return null
  }

  return (
    <>
      {createPortal(
        <div className="link-sharing-tour-backdrop" aria-hidden="true" />,
        modalDialog
      )}
      <OLOverlay
        show
        target={target}
        placement={placement}
        container={modalDialog}
      >
        <OLPopover
          id={`${id}-popover`}
          role="dialog"
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-body`}
          className="link-sharing-tour-popover"
        >
          <FocusTrap
            active
            focusTrapOptions={{
              initialFocus: false,
              onPostActivate: () => primaryButtonRef.current?.focus(),
              escapeDeactivates: false,
              clickOutsideDeactivates: false,
              allowOutsideClick: false,
              returnFocusOnDeactivate: true,
              setReturnFocus: () => returnFocusRef.current ?? false,
            }}
          >
            <div className="d-flex align-items-start justify-content-between gap-2">
              <div aria-live="polite">
                <h2 id={`${id}-title`} className="h5 mb-2">
                  {title}
                </h2>
                <p id={`${id}-body`}>{body}</p>
              </div>
              <Close variant="dark" onDismiss={() => close('dismiss')} />
            </div>
            <div className="d-flex justify-content-end">
              <OLButton
                ref={primaryButtonRef}
                variant="primary"
                size="sm"
                onClick={isLastStep ? () => close('complete') : onNext}
              >
                {isLastStep ? t('got_it') : t('next')}
              </OLButton>
            </div>
          </FocusTrap>
        </OLPopover>
      </OLOverlay>
    </>
  )
}
