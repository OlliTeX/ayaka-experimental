import { Trans, useTranslation } from 'react-i18next'
import { memo, useCallback, useEffect, useState } from 'react'
import OLButton from '@/shared/components/ol/ol-button'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'
import DiffViewer from './diff-viewer'
import getMeta from '@/utils/meta'
import { uploadBatch } from '@/infrastructure/batch-file-uploader'
import { debugConsole } from '@/utils/debugging'
import Notification from '@/shared/components/notification'
import { downloadFileContent } from '@/utils/download-file'
import { useLocation } from '@/shared/hooks/use-location'
import { sendMB } from '@/infrastructure/event-tracking'
import type { PermissionsLevel } from '@/features/ide-react/types/permissions'

type OfflineEdits = {
  /** One doc whose offline edits could not be combined with the server's. */
  reason: 'offline'
  baseContent: string
  targetContent: string
  docName: string | null
  rootFolderId: string | undefined
  reloadAfterClose?: boolean
}

type RefusedChanges = {
  /** Work the server would not take, kept in storage. Hiding reloads, as the editor is locked. */
  reason: 'refused'
  /** Lets go of the kept work before the modal hides on discard. */
  beforeClose: () => Promise<void>
  /** The user's access to the project now, which decides what they're told. */
  permissionsLevel: PermissionsLevel
}

export type UnableToSyncModalData = OfflineEdits | RefusedChanges

export type UnableToSyncModalProps = UnableToSyncModalData & {
  show: boolean
  onHide: () => void
}

// Generates the offline copy filename with a timestamp to avoid duplicates.
// e.g. main.tex -> main(offline-2026-07-27-14-07).tex
function buildOfflineFilename(docName: string | null): string {
  const now = new Date()
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
  ].join('-')
  const suffix = `(offline-${stamp})`
  if (!docName) {
    return `main${suffix}.tex`
  }
  const lastDot = docName.lastIndexOf('.')
  if (lastDot === -1) {
    return `${docName}${suffix}`
  }
  return `${docName.slice(0, lastDot)}${suffix}${docName.slice(lastDot)}`
}

function UnableToSyncModal(props: UnableToSyncModalProps) {
  const { show, onHide: onHideProp } = props
  const reloadAfterClose =
    props.reason === 'refused' || (props.reloadAfterClose ?? false)
  const location = useLocation()

  useEffect(() => {
    if (show) {
      sendMB('unable-to-sync-modal-shown')
    }
  }, [show])

  const onHide = useCallback(() => {
    onHideProp()
    if (reloadAfterClose) {
      location.reload()
    }
  }, [onHideProp, reloadAfterClose, location])

  return (
    <OLModal
      show={show}
      onHide={onHide}
      className="unable-to-sync-modal"
      backdrop="static"
      keyboard={false}
      centered
    >
      {props.reason === 'refused' ? (
        <RefusedChangesContent
          beforeClose={props.beforeClose}
          permissionsLevel={props.permissionsLevel}
          onHide={onHide}
        />
      ) : (
        <OfflineEditsContent
          baseContent={props.baseContent}
          targetContent={props.targetContent}
          docName={props.docName}
          rootFolderId={props.rootFolderId}
          onHide={onHide}
        />
      )}
    </OLModal>
  )
}

function OfflineEditsContent({
  baseContent,
  targetContent,
  docName,
  rootFolderId,
  onHide,
}: Omit<OfflineEdits, 'reason'> & { onHide: () => void }) {
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState(false)

  const handleDiscardChanges = useCallback(() => {
    sendMB('unable-to-sync-modal-click', { action: 'discard-changes' })
    onHide()
  }, [onHide])

  const handleDownload = useCallback(() => {
    sendMB('unable-to-sync-modal-click', { action: 'download' })
    downloadFileContent(targetContent, docName || 'document.txt')
  }, [targetContent, docName])

  const handleSaveAsNewFile = useCallback(async () => {
    sendMB('unable-to-sync-modal-click', { action: 'save-new-file' })
    const projectId = getMeta('ol-project_id')
    const filename = buildOfflineFilename(docName)

    setSaving(true)
    setSaveError(false)
    try {
      if (!rootFolderId) {
        throw new Error('rootFolderId not available')
      }
      const [result] = await uploadBatch(
        [
          {
            file: new Blob([targetContent], { type: 'text/plain' }),
            name: filename,
          },
        ],
        { projectId, folderId: rootFolderId }
      )
      if (result.status === 'error') {
        throw new Error(result.error)
      }
      onHide()
    } catch (error) {
      debugConsole.error('Failed to save offline changes as new file', error)
      sendMB('unable-to-sync-modal-error-shown')
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }, [docName, targetContent, rootFolderId, onHide])

  return (
    <>
      <OLModalHeader closeButton={false}>
        <OLModalTitle>{t('your_offline_edits_couldnt_be_synced')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <p>{t('offline_edits_couldnt_combine')}</p>
        <DiffViewer baseContent={baseContent} targetContent={targetContent} />
        <p className="mt-2">{t('offline_save_explanation')}</p>
        {saveError && (
          <Notification
            type="error"
            content={
              <Trans
                i18nKey="unable_to_save_check_connection_or_download"
                components={[
                  <a
                    key="download"
                    href="#"
                    onClick={e => {
                      e.preventDefault()
                      handleDownload()
                    }}
                  >
                    {t('download_file')}
                  </a>,
                ]}
              />
            }
          />
        )}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="danger-ghost" onClick={handleDiscardChanges}>
          {t('discard_changes')}
        </OLButton>
        <OLButton
          variant="primary"
          onClick={handleSaveAsNewFile}
          isLoading={saving}
          loadingLabel={t('saving')}
        >
          {t('save_as_new_file')}
        </OLButton>
      </OLModalFooter>
    </>
  )
}

function RefusedChangesContent({
  beforeClose,
  permissionsLevel,
  onHide,
}: Omit<RefusedChanges, 'reason'> & { onHide: () => void }) {
  const { t } = useTranslation()
  const [discarding, setDiscarding] = useState(false)
  const [discardError, setDiscardError] = useState(false)

  const handleDiscardChanges = useCallback(() => {
    sendMB('unable-to-sync-modal-click', { action: 'discard-changes' })
    setDiscardError(false)
    setDiscarding(true)
    beforeClose().then(onHide, error => {
      // Hiding would reload, and the kept work would be offered again unexplained.
      debugConsole.error('Failed to let go of kept work', error)
      setDiscarding(false)
      setDiscardError(true)
    })
  }, [beforeClose, onHide])

  return (
    <>
      <OLModalHeader closeButton={false}>
        <OLModalTitle>{t('your_offline_edits_couldnt_be_synced')}</OLModalTitle>
      </OLModalHeader>
      <OLModalBody>
        <p>
          {permissionsLevel === 'review'
            ? t(
                'you_now_have_review_only_access_so_we_couldnt_add_your_offline_changes'
              )
            : t(
                'you_now_have_view_only_access_so_we_couldnt_add_your_offline_changes'
              )}
        </p>
        {discardError && (
          <Notification
            type="error"
            content={t('we_couldnt_discard_your_changes')}
          />
        )}
      </OLModalBody>
      <OLModalFooter>
        <OLButton
          variant="danger-ghost"
          onClick={handleDiscardChanges}
          isLoading={discarding}
          loadingLabel={t('loading')}
        >
          {t('discard_changes')}
        </OLButton>
        {/* TODO: save the kept work as a new project.
        <OLButton variant="primary">
          {t('save_as_new_project')}
        </OLButton> */}
      </OLModalFooter>
    </>
  )
}

export default memo(UnableToSyncModal)
