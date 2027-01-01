import { FC } from 'react'
import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useTrackedChangesActions } from '@/features/review-panel/hooks/use-tracked-changes-actions'

const TrackedChangesActions: FC = () => {
  const { t } = useTranslation()
  const permissions = usePermissionsContext()
  const { changesInSelection, acceptChangesHandler, rejectChangesHandler } =
    useTrackedChangesActions()

  if (!permissions.write || changesInSelection.length === 0) {
    return null
  }

  return (
    <>
      <div className="editor-floating-menu-divider" />
      <OLTooltip
        id="editor-floating-menu-accept-changes"
        type="label"
        description={t('accept_selected_changes')}
        overlayProps={{ placement: 'right' }}
      >
        <button
          className="editor-floating-menu-button"
          onClick={acceptChangesHandler}
        >
          <MaterialIcon type="check" />
        </button>
      </OLTooltip>
      <OLTooltip
        id="editor-floating-menu-reject-changes"
        type="label"
        description={t('reject_selected_changes')}
        overlayProps={{ placement: 'right' }}
      >
        <button
          className="editor-floating-menu-button"
          onClick={rejectChangesHandler}
        >
          <MaterialIcon type="clear" />
        </button>
      </OLTooltip>
    </>
  )
}

export default TrackedChangesActions
