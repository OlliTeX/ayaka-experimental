import { useTranslation } from 'react-i18next'
import { memo, useEffect } from 'react'
import { useLocation } from '@/shared/hooks/use-location'
import OLButton from '@/shared/components/ol/ol-button'
import { sendMB } from '@/infrastructure/event-tracking'
import {
  OLModal,
  OLModalBody,
  OLModalFooter,
  OLModalHeader,
  OLModalTitle,
} from '@/shared/components/ol/ol-modal'

/**
 * - `file-tree-out-of-sync`: unlike a doc going out of sync, there is no local
 *   content to offer back.
 * - `project-moved-on`: a restricted user fell behind the current chunk, and
 *   may not read what came before it.
 */
export type ReloadEditorReason = 'file-tree-out-of-sync' | 'project-moved-on'

export type ReloadEditorModalProps = {
  reason: ReloadEditorReason | null
  onHide: () => void
}

function ReloadEditorModal({ reason, onHide }: ReloadEditorModalProps) {
  const { t } = useTranslation()
  const location = useLocation()

  useEffect(() => {
    if (reason) {
      sendMB(`${reason}-modal-shown`)
    }
  }, [reason])

  function done() {
    onHide()
    location.reload()
  }

  return (
    <OLModal
      show={reason !== null}
      onHide={done}
      className="out-of-sync-modal"
      backdrop={false}
      keyboard={false}
    >
      <OLModalHeader>
        <OLModalTitle>
          {reason === 'project-moved-on'
            ? t('project_has_moved_on')
            : t('out_of_sync')}
        </OLModalTitle>
      </OLModalHeader>
      <OLModalBody className="modal-body-share">
        {reason === 'project-moved-on'
          ? t('project_has_moved_on_detail')
          : t('file_tree_out_of_sync_detail')}
      </OLModalBody>
      <OLModalFooter>
        <OLButton variant="secondary" onClick={done}>
          {t('reload_editor')}
        </OLButton>
      </OLModalFooter>
    </OLModal>
  )
}

export default memo(ReloadEditorModal)
