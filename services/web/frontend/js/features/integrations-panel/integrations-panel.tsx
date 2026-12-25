import { ElementType } from 'react'
import importOverleafModules from '../../../macros/import-overleaf-module.macro'
import { useTranslation } from 'react-i18next'
import getMeta from '@/utils/meta'
import RailPanelHeader from '@/features/ide-react/components/rail/rail-panel-header'

const wakaTimeEnabled = getMeta('ol-ExposedSettings').wakaTimeEnabled

const allIntegrationPanelComponents = importOverleafModules(
  'integrationPanelComponents'
) as { import: { default: ElementType }; path: string }[]

const nextcloudSyncEnabled = getMeta('ol-ExposedSettings').nextcloudSyncEnabled

const integrationPanelComponents = allIntegrationPanelComponents.filter(
  ({ path }) =>
    (wakaTimeEnabled || !path.includes('wakatime')) &&
    (nextcloudSyncEnabled || !path.includes('nextcloud'))
)

// Single source for the rail panel AND the toolbar "Integrations" menu
// (owner request 2026-12-25): keep both surfaces in sync from one list.
export { integrationPanelComponents }

export default function IntegrationsPanel() {
  const { t } = useTranslation()

  return (
    <div className="integrations-panel">
      <RailPanelHeader title={t('integrations')} />
      {integrationPanelComponents.map(
        ({ import: { default: Component }, path }) => (
          <Component key={path} />
        )
      )}
    </div>
  )
}
