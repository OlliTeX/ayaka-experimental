import { OLDropdownItem } from '@/shared/components/ol/ol-dropdown-menu'
import { useTranslation } from 'react-i18next'
import getMeta from '@/utils/meta'
import type { NavbarSessionUser } from '@/shared/components/types/navbar'
import DropdownListItem from '@/shared/components/dropdown/dropdown-list-item'
import NavDropdownDivider from './nav-dropdown-divider'
import NavDropdownLinkItem from './nav-dropdown-link-item'
import { useDsNavStyle } from '@/features/project-list/components/use-is-ds-nav'
import { SignOut } from '@phosphor-icons/react'
import ThemeToggle from '@/features/project-list/components/sidebar/theme-toggle'
import useInstanceFeatures from '@modules/instance-features/frontend/js/use-instance-features'
import { OfflineDocBackup } from '@/features/ide-react/editor/offline-doc-backup'
import { ConnectionOutageTracker } from '@/features/ide-react/editor/connection-outage-tracker'

export function AccountMenuItems({
  sessionUser,
  showSubscriptionLink,
  showThemeToggle = false,
}: {
  sessionUser: NavbarSessionUser
  showSubscriptionLink: boolean
  showThemeToggle?: boolean
}) {
  const { t } = useTranslation()
  const logOutFormId = 'logOutForm'
  const dsNavStyle = useDsNavStyle()
  const hasOverallThemes = Boolean(getMeta('ol-overallThemes'))
  const wakaTimeEnabled = Boolean(getMeta('ol-ExposedSettings')?.wakaTimeEnabled)
  // owner r21 (D): the Project synchronisation page only carries content when
  // a sync surface exists (gitBridge / wakatime / nextcloud / SaaS) — mirror
  // ProjectSynchronisationSection's own renderSyncSection condition so the
  // Account-dropdown item never links to a header-only page.
  const syncSurfaceVisible =
    Boolean(getMeta('ol-gitBridgeEnabled')) ||
    Boolean(getMeta('ol-isSaas')) ||
    wakaTimeEnabled ||
    Boolean(getMeta('ol-ExposedSettings')?.nextcloudSyncEnabled)
  // owner r21 (C2): the Reference managers page only makes sense when at
  // least one reference-manager connector has server-wide credentials; hide
  // the account-menu link otherwise (matches ReferenceManagersSection).
  const { zotero, mendeley } = useInstanceFeatures()

  return (
    <>
      <OLDropdownItem as="li" disabled role="menuitem">
        {sessionUser.email}
      </OLDropdownItem>
      <NavDropdownDivider />
      <NavDropdownLinkItem href="/user/settings">
        {t('account_settings')}
      </NavDropdownLinkItem>
      {syncSurfaceVisible ? (
        <NavDropdownLinkItem href="/user/project-synchronisation">
          {t('project_synchronisation')}
        </NavDropdownLinkItem>
      ) : null}
      {(zotero || mendeley) ? (
        <NavDropdownLinkItem href="/user/reference-managers">
          {t('reference_managers')}
        </NavDropdownLinkItem>
      ) : null}
      <NavDropdownLinkItem href="/user/highlight">
        {t('highlight')}
      </NavDropdownLinkItem>
      {getMeta('ol-ExposedSettings')?.llmAllowUserSettings ? (
        <NavDropdownLinkItem href="/user/llm-settings">
          {t('ai_settings', 'AI Settings')}
        </NavDropdownLinkItem>
      ) : null}
      <NavDropdownLinkItem href="/user/symbol-palette">
        {t('symbol_palette')}
      </NavDropdownLinkItem>
      <NavDropdownLinkItem href="/user/keybind">
        {t('keybindings')}
      </NavDropdownLinkItem>
      {wakaTimeEnabled ? (
        <NavDropdownLinkItem href="/user/coding-statistics">
          {t('wakapi_coding_statistics', { defaultValue: 'Coding statistics' })}
        </NavDropdownLinkItem>
      ) : null}
      {showSubscriptionLink ? (
        <NavDropdownLinkItem href="/user/subscription">
          {t('subscription')}
        </NavDropdownLinkItem>
      ) : null}
      {showThemeToggle && hasOverallThemes && (
        <DropdownListItem>
          <ThemeToggle />
        </DropdownListItem>
      )}

      <NavDropdownDivider />
      <DropdownListItem>
        {
          // The button is outside the form but still belongs to it via the
          // form attribute. The reason to do this is that if the button is
          // inside the form, screen readers will not count it in the total
          // number of menu items
        }
        <OLDropdownItem
          as="button"
          type="submit"
          form={logOutFormId}
          role="menuitem"
          className="d-flex align-items-center justify-content-between"
        >
          <span>{t('log_out')}</span>
          {dsNavStyle && <SignOut size={16} />}
        </OLDropdownItem>
        <form
          id={logOutFormId}
          method="POST"
          action="/logout"
          onSubmit={() => {
            OfflineDocBackup.clearAll()
            ConnectionOutageTracker.clearAll()
          }}
        >
          <input type="hidden" name="_csrf" value={getMeta('ol-csrfToken')} />
        </form>
      </DropdownListItem>
    </>
  )
}
