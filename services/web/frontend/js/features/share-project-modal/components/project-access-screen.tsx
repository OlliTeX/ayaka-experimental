import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditorContext } from '@/shared/context/editor-context'
import { FullSizeLoadingSpinner } from '@/shared/components/loading-spinner'
import ClickableElementEnhancer from '@/shared/components/clickable-element-enhancer'
import {
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import CopySharingLinkButton from './copy-sharing-link-button'
import FooterSuccessMessage from './footer-success-message'
import getMeta from '@/utils/meta'
import GiveFeedbackLink from './give-feedback-link'
import { useShareProjectContext } from './share-project-modal'
import { useCanManageAccess } from '@/features/share-project-modal/hooks/use-can-manage-access'
import type { ShareModalScreen } from './share-project-modal-content'

const ReadOnlyTokenLink = lazy(() =>
  import('./link-sharing').then(({ ReadOnlyTokenLink }) => ({
    // re-export as default -- lazy can only handle default exports.
    default: ReadOnlyTokenLink,
  }))
)

const ShareModalBody = lazy(() => import('./share-modal-body'))

export default function ProjectAccessScreen({
  setScreen,
  projectName,
  cancel,
}: {
  setScreen: React.Dispatch<React.SetStateAction<ShareModalScreen>>
  projectName?: string
  cancel: () => void
}) {
  const { t } = useTranslation()
  const { error, inFlight, projectAccess } = useShareProjectContext()
  const { isRestrictedTokenMember, isProjectOwner } = useEditorContext()
  const canManageAccess = useCanManageAccess()
  const isSaas = getMeta('ol-isSaas')

  const hasCopyableLink =
    projectAccess === 'onlyInvitedPeople' ||
    projectAccess === 'anyoneWithTheLink' ||
    Boolean(projectAccess?.startsWith('anyoneInXyzWithTheLink'))

  return (
    <>
      <OLModalHeader>
        <div className="d-flex flex-grow-1 justify-content-between">
          <OLModalTitle>
            {projectName
              ? t('share_project_name', { projectName })
              : t('share_project')}
          </OLModalTitle>
          {isSaas && isProjectOwner && <GiveFeedbackLink />}
        </div>
      </OLModalHeader>
      <OLModalBody className="modal-body-share modal-redesign">
        <div>
          <Suspense fallback={<FullSizeLoadingSpinner minHeight="15rem" />}>
            {isRestrictedTokenMember ? (
              <ReadOnlyTokenLink />
            ) : (
              <ShareModalBody setScreen={setScreen} error={error} />
            )}
          </Suspense>
        </div>
      </OLModalBody>
      <OLModalFooter>
        <div className="d-flex flex-grow-1 flex-wrap gap-2">
          {canManageAccess && hasCopyableLink && <CopySharingLinkButton />}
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
      </OLModalFooter>
    </>
  )
}
