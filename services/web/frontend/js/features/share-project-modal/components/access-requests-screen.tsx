import { lazy, Suspense, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import { useEditorContext } from '@/shared/context/editor-context'
import { useProjectContext } from '@/shared/context/project-context'
import { FullSizeLoadingSpinner } from '@/shared/components/loading-spinner'
import ClickableElementEnhancer from '@/shared/components/clickable-element-enhancer'
import {
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import AccessRequestsBulkBar from './access-requests-bulk-bar'
import { ErrorNotification } from './error-message'
import FooterSuccessMessage from './footer-success-message'
import GiveFeedbackLink from './give-feedback-link'
import { useShareProjectContext } from './share-project-modal'
import type { UserId } from '../../../../../types/user'
import type { ShareModalScreen } from './share-project-modal-content'

const AccessRequests = lazy(() => import('./access-requests'))

export default function AccessRequestsScreen({
  setScreen,
  cancel,
}: {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
  cancel: () => void
}) {
  const { t } = useTranslation()
  const { error, inFlight } = useShareProjectContext()
  const { isProjectOwner } = useEditorContext()
  const { project } = useProjectContext()
  const [selectedRequestIds, setSelectedRequestIds] = useState<Set<UserId>>(
    () => new Set()
  )

  // filter out requests that have already been handled (eg: in another tab, by another editing manager, etc)
  const editAccessRequests = project?.editAccessRequests
  useEffect(() => {
    setSelectedRequestIds(ids => {
      const pendingIds = new Set(
        (editAccessRequests ?? []).map(request => request._id)
      )
      const next = new Set([...ids].filter(id => pendingIds.has(id)))
      return next.size === ids.size ? ids : next
    })
  }, [editAccessRequests])

  // we show the bar only once at least one grant has been selected
  const showBulkBar = (editAccessRequests ?? []).some(request =>
    selectedRequestIds.has(request._id)
  )

  return (
    <>
      <OLModalHeader>
        <div className="d-flex flex-grow-1 justify-content-between">
          <OLButton
            variant="ghost"
            onClick={() => setScreen('project-access')}
            leadingIcon="arrow_back_ios_new"
          >
            {t('back')}
          </OLButton>
          {isProjectOwner && <GiveFeedbackLink />}
        </div>
      </OLModalHeader>
      <OLModalBody className="modal-body-share modal-redesign">
        <ErrorNotification error={error} />
        <Suspense fallback={<FullSizeLoadingSpinner minHeight="15rem" />}>
          <AccessRequests
            setScreen={setScreen}
            selectedRequestIds={selectedRequestIds}
            setSelectedRequestIds={setSelectedRequestIds}
          />
        </Suspense>
      </OLModalBody>
      <OLModalFooter
        className={classNames({ 'modal-footer-bulk-actions': showBulkBar })}
      >
        {showBulkBar ? (
          <AccessRequestsBulkBar
            selectedRequestIds={selectedRequestIds}
            setSelectedRequestIds={setSelectedRequestIds}
            setScreen={setScreen}
          />
        ) : (
          <>
            <div className="d-flex flex-grow-1 flex-wrap gap-2">
              <FooterSuccessMessage />
            </div>
            <ClickableElementEnhancer
              onClick={cancel}
              as={OLButton}
              variant="ghost"
              isLoading={inFlight}
            >
              {t('close')}
            </ClickableElementEnhancer>
          </>
        )}
      </OLModalFooter>
    </>
  )
}
