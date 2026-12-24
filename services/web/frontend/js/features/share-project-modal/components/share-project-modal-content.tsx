import { useTranslation } from 'react-i18next'
import { useState } from 'react'
import {
  OLModal,
  OLModalBody,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import { ErrorBoundaryFallback } from '@/shared/components/error-boundary-fallback'
import withErrorBoundary from '@/infrastructure/error-boundary'
import AccessRequestsScreen from './access-requests-screen'
import ProjectAccessScreen from './project-access-screen'

export type ShareModalScreen = 'project-access' | 'access-requests'

type ShareProjectModalContentProps = {
  cancel: () => void
  show: boolean
  animation: boolean
  projectName?: string
}

export default function ShareProjectModalContent({
  show,
  cancel,
  animation,
  projectName,
}: ShareProjectModalContentProps) {
  return (
    <OLModal
      show={show}
      onHide={cancel}
      themed
      className="modal-link-share"
      animation={animation}
    >
      <ShareProjectModalContentInnerWithErrorBoundary
        projectName={projectName}
        cancel={cancel}
      />
    </OLModal>
  )
}

function ShareProjectModalContentInner({
  projectName,
  cancel,
}: Pick<ShareProjectModalContentProps, 'projectName' | 'cancel'>) {
  const [screen, setScreen] = useState<ShareModalScreen>('project-access')

  return screen === 'access-requests' ? (
    <AccessRequestsScreen setScreen={setScreen} cancel={cancel} />
  ) : (
    <ProjectAccessScreen
      setScreen={setScreen}
      projectName={projectName}
      cancel={cancel}
    />
  )
}

const ShareProjectModalContentInnerFallback = () => {
  const { t } = useTranslation()
  return (
    <>
      <OLModalHeader>
        <OLModalTitle>{t('generic_something_went_wrong')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <ErrorBoundaryFallback />
      </OLModalBody>
    </>
  )
}

const ShareProjectModalContentInnerWithErrorBoundary = withErrorBoundary(
  ShareProjectModalContentInner,
  () => <ShareProjectModalContentInnerFallback />
)
