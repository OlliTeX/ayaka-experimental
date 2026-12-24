import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import OLButton from '@/shared/components/ol/ol-button'
import OLSpinner from '@/shared/components/ol/ol-spinner'
import OLFormCheckbox from '@/shared/components/ol/ol-form-checkbox'
import OLFormGroup from '@/shared/components/ol/ol-form-group'
import OLFormLabel from '@/shared/components/ol/ol-form-label'
import Notification from '@/shared/components/notification'
import { requestAccess } from '@/features/share-project-modal/utils/api'
import { useProjectContext } from '@/shared/context/project-context'
import { useUserContext } from '@/shared/context/user-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import useAsync from '@/shared/hooks/use-async'
import { RequestedPrivilegeLevel } from '@/shared/context/types/project-metadata'
import { canOfferReviewerRole } from '@/features/share-project-modal/utils/reviewer-role'

export default function RequestAccessModal({
  show,
  onSuccess,
  onCancel,
}: {
  show: boolean
  onSuccess: (privilegeLevel: RequestedPrivilegeLevel) => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { projectId } = useProjectContext()
  const { email } = useUserContext()
  const { permissionsLevel } = useIdeReactContext()
  const { isLoading, isError, runAsync, reset } = useAsync()

  // Reviewers can only step up to editor, so they get no choice; viewers can
  // ask to be an editor or a reviewer.
  const isReviewer = permissionsLevel === 'review'
  const editorOnly = isReviewer || !canOfferReviewerRole()

  const [privilegeLevel, setPrivilegeLevel] =
    useState<RequestedPrivilegeLevel>('readAndWrite')

  // Built with static t() calls (not t(dynamicKey)) so the keys are picked up
  // by the translation extractor and never render as raw key strings.
  const levelOptions: {
    key: RequestedPrivilegeLevel
    label: string
    description: string
  }[] = [
    {
      key: 'readAndWrite',
      label: t('editor'),
      description: t('edit_content_directly'),
    },
    {
      key: 'review',
      label: t('reviewer'),
      description: t('edits_become_suggestions'),
    },
  ]

  const requestedLevel: RequestedPrivilegeLevel = editorOnly
    ? 'readAndWrite'
    : privilegeLevel

  function submit() {
    runAsync(requestAccess(projectId, requestedLevel))
      .then(() => onSuccess(requestedLevel))
      .catch(() => {})
  }

  function cancel() {
    if (isLoading) {
      return
    }
    reset()
    onCancel()
  }

  return (
    <OLModal show={show} onHide={onCancel}>
      <OLModalHeader>
        <OLModalTitle>
          {editorOnly ? t('request_editor_access') : t('request_access')}
        </OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <p>{t('signed_in_as_email', { email })}</p>
        {isReviewer && (
          <p>{t('you_already_have_reviewer_access_request_editor_access')}</p>
        )}
        {!editorOnly && (
          <OLFormGroup as="fieldset">
            <OLFormLabel as="legend">
              {t('choose_your_access_level')}
            </OLFormLabel>
            {levelOptions.map(option => (
              <OLFormCheckbox
                key={option.key}
                type="radio"
                id={`request-access-level-${option.key}`}
                name="request-access-level"
                value={option.key}
                checked={privilegeLevel === option.key}
                onChange={() => setPrivilegeLevel(option.key)}
                disabled={isLoading}
                label={option.label}
                description={option.description}
              />
            ))}
          </OLFormGroup>
        )}
        <Notification
          type="info"
          content={t(
            'your_name_and_email_will_be_shared_with_the_project_owner_and_other_collaborators'
          )}
          className="mb-0"
        />
        {isError && (
          <Notification
            type="error"
            content={t('generic_something_went_wrong')}
            className="mb-0 mt-3"
          />
        )}
      </OLModalBody>
      <OLModalFooter>
        <div className="me-auto">{isLoading && <OLSpinner size="sm" />}</div>
        <OLButton variant="secondary" onClick={cancel} disabled={isLoading}>
          {t('cancel')}
        </OLButton>
        <OLButton variant="primary" onClick={submit} disabled={isLoading}>
          {t('send_request')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}
