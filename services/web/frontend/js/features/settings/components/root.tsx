import SecuritySection from '@/features/settings/components/security-section'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'
import getMeta from '../../../utils/meta'
import EmailsSection from './emails-section'
import AccountInfoSection from './account-info-section'
import ManagedAccountAlert from './managed-account-alert'
import PasswordSection from './password-section'
import LinkingSection from './linking-section'
import BetaProgramSection from './beta-program-section'
import LabsProgramSection from './labs-program-section'
import LLMUserSection from './llm-user-section'
import SessionsSection from './sessions-section'
import NewsletterSection from './newsletter-section'
import LeaveSection from './leave-section'
import * as eventTracking from '../../../infrastructure/event-tracking'
import { UserProvider } from '../../../shared/context/user-context'
import { SSOProvider } from '../context/sso-context'
import useWaitForI18n from '../../../shared/hooks/use-wait-for-i18n'
import { SSOAlert } from './emails/sso-alert'
import OLPageContentCard from '@/shared/components/ol/ol-page-content-card'
import { setSidebarNavEntries } from '@/shared/components/sidebar/sidebar-nav-entries'
import { isSplitTestEnabled } from '../../../utils/splitTestUtils'
import NotificationsSection from './notifications-section'

// Module-provided settings sections (e.g. the WakaTime coding-statistics
// panel). Each entry is a default-exported component; sections gate
// themselves on their own feature flags.
const settingsEntries = importOverleafModules('settingsEntries') as {
  import: { default: ComponentType }
  path: string
}[]

type SectionId =
  | 'emails'
  | 'account'
  | 'password'
  | 'security'
  | 'linking'
  | 'beta'
  | 'labs'
  | 'llm'
  | 'sessions'
  | 'notifications'
  | 'newsletter'
  | 'leave'

/**
 * Settings console, switcher-style (owner review 2026-12-22: use
 * /admin/llm/settings as the UI template): the sections are published into
 * the ds-nav rail as filter-style entries; the content column shows only the
 * active section. Previously a single stacked card separated by <hr>.
 */
function SettingsPageRoot() {
  const { isReady } = useWaitForI18n()
  const [active, setActive] = useState<SectionId>('emails')

  useEffect(() => {
    eventTracking.sendMB('settings-view')
  }, [])

  // Deep links (#section-id) activate the matching section.
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (id) setActive(id as SectionId)
  }, [])

  return (
    <UserProvider>
      <OLPageContentCard>
        <div className="settings-switcher" data-active={active}>
          <ManagedAccountAlert />
          <SSOAlert />
          {isReady ? (
            <SettingsPageContent active={active} onSelect={setActive} />
          ) : null}
        </div>
      </OLPageContentCard>
    </UserProvider>
  )
}

function SettingsPageContent({
  active,
  onSelect,
}: {
  active: SectionId
  onSelect: (id: SectionId) => void
}) {
  const { t } = useTranslation()
  const { isOverleaf, labsEnabled, llmAllowUserSettings } = getMeta('ol-ExposedSettings')
  const inNotificationsSplitTest = isSplitTestEnabled('email-notifications')

  // Rail entries mirror the visible sections, in the old stacking order.
  const entries: { id: SectionId; label: string; node: ReactNode }[] = [
    { id: 'emails', label: t('emails_and_affiliations_title'), node: <EmailsSection /> },
    { id: 'account', label: t('update_account_info'), node: <AccountInfoSection /> },
    { id: 'password', label: t('change_password'), node: <PasswordSection /> },
    { id: 'security', label: t('security'), node: <SecuritySection /> },
    { id: 'linking', label: t('project_synchronisation'), node: <SSOProvider><LinkingSection /></SSOProvider> },
  ]
  if (isOverleaf) {
    entries.push({ id: 'beta', label: t('sharelatex_beta_program'), node: <BetaProgramSection /> })
  }
  if (labsEnabled) {
    entries.push({ id: 'labs', label: t('get_exclusive_access_to_labs'), node: <LabsProgramSection /> })
  }
  if (llmAllowUserSettings) {
    entries.push({ id: 'llm', label: t('llm_section_title'), node: <LLMUserSection /> })
  }
  entries.push({ id: 'sessions', label: t('sessions'), node: <SessionsSection /> })
  if (isOverleaf) {
    entries.push(
      inNotificationsSplitTest
        ? { id: 'notifications', label: t('email_preferences'), node: <NotificationsSection /> }
        : { id: 'newsletter', label: t('newsletter'), node: <NewsletterSection /> }
    )
    entries.push({ id: 'leave', label: t('need_to_leave'), node: <LeaveSection /> })
  }
  for (const { import: { default: Component }, path } of settingsEntries) {
    entries.push({ id: path as SectionId, label: path, node: <Component /> })
  }

  useEffect(() => {
    setSidebarNavEntries({
      node: (
        <ul className="list-unstyled project-list-filters">
          {entries.map((s) => (
            <li key={s.id} className={active === s.id ? 'active' : ''}>
              <button
                type="button"
                className="sidebar-filter-button"
                aria-current={active === s.id ? 'page' : undefined}
                onClick={() => onSelect(s.id)}
              >
                {s.label}
              </button>
            </li>
          ))}
        </ul>
      ),
      label: t('account_settings'),
    })
  }, [entries, active, onSelect, t])

  useEffect(() => () => setSidebarNavEntries(null), [])

  return (
    <div>
      {entries.map((s) => (
        <div key={s.id} id={s.id} data-sec={s.id}>
          {s.node}
        </div>
      ))}
    </div>
  )
}

export default SettingsPageRoot