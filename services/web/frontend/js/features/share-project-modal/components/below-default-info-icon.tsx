import { useTranslation } from 'react-i18next'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'
import { useProjectContext } from '@/shared/context/project-context'
import { useCanChangeWorkspaceAccessLevel } from '../hooks/use-can-change-workspace-access-level'

export function belowDefaultDescriptionId(id: string) {
  return `${id}-description`
}

function useBelowLevelMessage(belowProjectLevel: boolean) {
  const { t } = useTranslation()
  const { project } = useProjectContext()
  const canChangeLevel = useCanChangeWorkspaceAccessLevel()

  if (belowProjectLevel) {
    if (canChangeLevel) {
      return t('below_project_group_access_level')
    }
  } else if (project?.workspace?.isAdmin) {
    return t('below_default_access_level_change_in_feature_controls')
  }
  return t('below_default_access_level_contact_group_admin')
}

export default function BelowDefaultInfoIcon({
  id,
  belowProjectLevel = false,
}: {
  id: string
  belowProjectLevel?: boolean
}) {
  const message = useBelowLevelMessage(belowProjectLevel)

  return (
    <>
      <OLTooltip
        id={id}
        description={message}
        overlayProps={{ placement: 'top' }}
      >
        <span className="d-inline-flex pe-auto">
          <MaterialIcon type="info" unfilled />
        </span>
      </OLTooltip>
      <span id={belowDefaultDescriptionId(id)} hidden>
        {message}
      </span>
    </>
  )
}
