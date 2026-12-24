import { useContext, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import {
  useEditorSession,
  useOfflineModeIsOff,
} from '@/features/ide-react/context/editor-session-context'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'

export default function OfflineModeOffIndicator() {
  const { t } = useTranslation()
  const editorSession = useEditorSession()
  const offlineModeIsOff = useOfflineModeIsOff()
  const [storageFailing, setStorageFailing] = useState(false)
  const snapshotContext = useContext(SnapshotContext)
  // The editor is read-only until that work has been sent, see `PermissionsProvider`.
  const takingAbandonedWork =
    !!snapshotContext?.historyOtReady && !snapshotContext.abandonedWorkSent

  useEffect(
    () => editorSession.watchFailing(setStorageFailing),
    [editorSession]
  )

  // Storage failing first: unlike going without offline mode, it loses work on a reload.
  let warning
  if (storageFailing && takingAbandonedWork) {
    warning = t('offline_changes_another_tab_left_wait_for_storage')
  } else if (storageFailing) {
    warning = t('offline_changes_are_not_being_stored')
  } else if (offlineModeIsOff) {
    warning = t('offline_mode_is_off')
  }

  // TODO(a11y): the tooltip opens on hover only, as nothing here takes focus, so a
  // keyboard user cannot read the warning. Lint refuses a tabIndex on an image: the
  // trigger needs to be an element that takes focus by its role.
  return (
    <>
      {warning && (
        <OLTooltip
          type="label"
          id="tooltip-offline-mode-off-indicator"
          description={warning}
          overlayProps={{ delay: 0, placement: 'bottom' }}
        >
          <div className="ide-redesign-toolbar-offline-indicator" role="img">
            <MaterialIcon type="warning" />
          </div>
        </OLTooltip>
      )}
      {/* Mounted throughout, as a screen reader announces only what changes in it. */}
      {fileTreeIsInHistory() && (
        <div className="visually-hidden" role="status">
          {warning}
        </div>
      )}
    </>
  )
}
