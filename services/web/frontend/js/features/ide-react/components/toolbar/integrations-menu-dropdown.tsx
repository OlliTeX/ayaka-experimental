import { ElementType } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuBarDropdown } from '@/shared/components/menu-bar/menu-bar-dropdown'
import {
  integrationPanelComponents,
} from '@/features/integrations-panel/integrations-panel'

/**
 * Owner request 2026-12-25 (r20): the Integrations options lived in the IDE
 * railbar section; the owner wants them as a toolbar menu-bar entry between
 * "Format" and "Help" instead. The menu stacks the same card components the
 * rail panel rendered (single source: integrationPanelComponents), so every
 * integration keeps its exact href/onClick behaviour. The card chrome is
 * blended into the dropdown via CSS-variable re-declaration (see
 * stylesheets/components/integrations-panel.scss).
 */
const IntegrationsMenuDropdown = () => {
  const { t } = useTranslation()

  return (
    <MenuBarDropdown
      title={t('integrations')}
      id="integrations"
      className="ide-redesign-toolbar-dropdown-toggle-subdued ide-redesign-toolbar-button-subdued ide-redesign-toolbar-integrations-menu-toggle"
    >
      <div className="integrations-menu-dropdown-body">
        {integrationPanelComponents.map(
          ({ import: { default: Component }, path }) => (
            <Component key={path} />
          )
        )}
      </div>
    </MenuBarDropdown>
  )
}

export default IntegrationsMenuDropdown

// Keep the ElementType reference meaningful for type consumers of this module.
export type IntegrationsMenuDropdownComponent = ElementType