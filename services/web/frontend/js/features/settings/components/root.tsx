import SecuritySection from '@/features/settings/components/security-section'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import importOverleafModules from '../../../../macros/import-overleaf-module.macro'
import getMeta from '../../../utils/meta'
import EmailsSection from './emails-section'
import AccountInfoSection from './account-info-section'
import ManagedAccountAlert from './managed-account-alert'
import PasswordSection from './password-section'
import LinkingSection, { useVisibleSubscriptions, hasSettingsLinkingContent } from './linking-section'
import BetaProgramSection from './beta-program-section'
import LabsProgramSection from './labs-program-section'
import SessionsSection from './sessions-section'
import FeedbackSection from './feedback-section'
import NewsletterSection from './newsletter-section'
import LeaveSection from './leave-section'
import * as eventTracking from '../../../infrastructure/event-tracking'
import { UserProvider } from '../../../shared/context/user-context'
import { SSOProvider } from '../context/sso-context'
import useWaitForI18n from '../../../shared/hooks/use-wait-for-i18n'
import { SSOAlert } from './emails/sso-alert'
import OLPageContentCard from '@/shared/components/ol/ol-page-content-card'
import { setSidebarNavEntries } from '@/shared/components/sidebar/sidebar-nav-entries'
/* eslint-disable react-hooks/exhaustive-deps */
import MaterialIcon from '@/shared/components/material-icon'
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
  | 'feedback'
  | 'leave'

/**
 * Settings console, switcher-style (owner review 2026-12-22: use
 * /admin/llm/settings as the UI template): the sections are published into
 * the ds-nav rail as filter-style entries; the content column shows only the
 * active section. Previously a single stacked card separated by <hr>.
 */
function SettingsPageRootInner() {
  const { t } = useTranslation()
  const { isReady } = useWaitForI18n()
  // owner review 2026-12-22 r3 (C1): opening /user/settings defaults to the
  // first visible section (Update account info when there are no affiliations);
  // the child re-points the selection if the default is not offered.
  const [active, setActive] = useState<SectionId>('account')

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
      <>
        {/* owner r12 (D): the page header lives outside the card, like the
            template's page grammar */}
        <div className="page-header">
          <h1 className="ds-page-header-title settings-page-title"><span className="material-symbols" aria-hidden="true">manage_accounts</span>{t('settings')}</h1>
          <p className="ds-page-header-desc">{t('settings_page_desc')}</p>
        </div>
        <OLPageContentCard>
          <div className="settings-switcher" data-active={active}>
            <ManagedAccountAlert />
            <SSOAlert />
            {isReady ? (
              <SettingsPageContent active={active} onSelect={setActive} />
            ) : null}
          </div>
        </OLPageContentCard>
      </>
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
  const { isOverleaf, labsEnabled } = getMeta('ol-ExposedSettings')
  const inNotificationsSplitTest = isSplitTestEnabled('email-notifications')

  // Rail entries mirror the visible sections, in the old stacking order.
  // The array is rebuilt every render by design; identity is not the contract.
  const entryIcons: Record<string, string> = {
    emails: 'mail',
    account: 'person',
    password: 'lock',
    security: 'security',
    linking: 'link',
    beta: 'rocket_launch',
    labs: 'science',
    sessions: 'devices_other',
    feedback: 'feedback',
    notifications: 'notifications',
    newsletter: 'article',
    leave: 'logout',
  }
  const entries: { id: SectionId; label: string; node: ReactNode; icon?: string }[] = []
  // owner review 2026-12-22 r2 (F): entries whose section renders nothing for
  // this user are not offered at all (no dead rail buttons)
  const exposed = getMeta('ol-ExposedSettings')
  if (exposed.hasAffiliationsFeature) {
    entries.push({ id: 'emails', label: t('emails_and_affiliations_title'), node: <EmailsSection /> })
  }
  entries.push(
    { id: 'account', label: t('update_account_info'), node: <AccountInfoSection /> },
    { id: 'password', label: t('change_password'), node: <PasswordSection /> },
  )
  if ((getMeta('ol-memberOfSSOEnabledGroups') || []).length > 0) {
    entries.push({ id: 'security', label: t('security'), node: <SecuritySection /> })
  }
  // owner review 2026-12-22 r2 (G): project-sync + reference managers moved
  // to their own routes; what is left (SSO linked accounts / AI feedback)
  // only gets an entry when it actually renders something
  const subs = useVisibleSubscriptions()
  if (hasSettingsLinkingContent(Object.keys(subs).length)) {
    entries.push({ id: 'linking', label: t('linked_accounts'), node: <LinkingSection /> })
  }
  if (isOverleaf) {
    entries.push({ id: 'beta', label: t('sharelatex_beta_program'), node: <BetaProgramSection /> })
  }
  if (labsEnabled) {
    entries.push({ id: 'labs', label: t('get_exclusive_access_to_labs'), node: <LabsProgramSection /> })
  }
  // owner review 2026-12-22 (I2): user LLM settings live on their own page
  // (/user/llm-settings), not as a section of /user/settings
  entries.push({ id: 'sessions', label: t('sessions'), node: <SessionsSection /> })
  // owner item D (2026-12-23): feedback form for every signed-in user
  entries.push({ id: 'feedback', label: t('feedback'), node: <FeedbackSection /> })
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

  // owner review 2026-12-23 r11 (I): glyphs for the rail entries
  for (const e of entries) if (!e.icon) e.icon = entryIcons[e.id]
  // entries is rebuilt every render; the id list is the real dependency
  useEffect(() => {
    setSidebarNavEntries({
      node: (
        <ul className="list-unstyled project-list-filters">
          {entries.map((s) => (
            <li key={s.id} className={active === s.id ? 'active' : ''}>
              <button
                type="button"
                className={s.icon ? 'sidebar-filter-button sidebar-filter-button-with-icon' : 'sidebar-filter-button'}
                aria-current={active === s.id ? 'page' : undefined}
                onClick={() => onSelect(s.id)}
              >
                {s.icon && (
                  <span className="icon">
                    <MaterialIcon type={s.icon} />
                  </span>
                )}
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

function SettingsPageRoot() {
  return (
    <SSOProvider>
      <SettingsPageRootInner />
    </SSOProvider>
  )
}

export default SettingsPageRoot