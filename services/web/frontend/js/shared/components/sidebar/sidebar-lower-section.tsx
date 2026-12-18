import { type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import classnames from 'classnames'
import {
  BookOpenText,
  Folder,
  Question,
  Shield,
  SquaresFour,
  User,
} from '@phosphor-icons/react'
import {
  OLDropdown,
  OLDropdownToggle,
  OLDropdownMenu,
} from '@/shared/components/ol/ol-dropdown-menu'
import getMeta from '@/utils/meta'
import MaterialIcon from '@/shared/components/material-icon'
import { NavDropdownMenuItems } from '@/shared/components/navbar/nav-dropdown-from-data'
import { NavbarDropdownItemData } from '@/shared/components/types/navbar'
import { useContactUsModal } from '@/shared/hooks/use-contact-us-modal'
import { UserProvider } from '@/shared/context/user-context'
import { AccountMenuItems } from '@/shared/components/navbar/account-menu-items'
import { AdminMenuItems } from '@/shared/components/navbar/admin-menu-items'
import { sendMB } from '@/infrastructure/event-tracking'

/** Which unified sidebar-lower nav item is the current page. */
export type SidebarLowerNavActive =
  | 'projects'
  | 'library'
  | 'templates'
  | 'admin'

export function SidebarLowerSection({
  showThemeToggle = false,
  activeNav,
  accountRef,
  onAccountOpen,
  children,
}: {
  showThemeToggle?: boolean
  /** Marks the unified nav item matching the current page (active styling). */
  activeNav?: SidebarLowerNavActive
  accountRef?: Ref<HTMLButtonElement>
  onAccountOpen?: () => void
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  const { showModal: showContactUsModal, modal: contactUsModal } =
    useContactUsModal({
      autofillProjectUrl: false,
    })
  const {
    sessionUser,
    showSubscriptionLink,
    items,
    dsName,
    dsNameLink,
    canDisplayAdminMenu,
    canDisplayAdminRedirect,
    canDisplaySplitTestMenu,
    canDisplayProjectUrlLookup,
    canDisplaySurveyMenu,
    canDisplayScriptLogMenu,
    canDisplayLlmAdminMenu,
    canDisplayInstanceStats,
    adminUrl,
  } = getMeta('ol-navbar')
  const helpItem = items.find(
    item => item.text === 'help_and_resources'
  ) as NavbarDropdownItemData
  // Same gating as the top navbar's AdminMenu.
  const showAdminNav = Boolean(
    canDisplayAdminMenu || canDisplayAdminRedirect || canDisplaySplitTestMenu
  )

  return (
    <>
      {children}
      <nav aria-label={t('account_help')}>
        <ul className="list-unstyled ds-nav-dropdown-list">
          <li>
            <a
              href="/project"
              className={classnames('ds-nav-page-switcher-item', {
                active: activeNav === 'projects',
              })}
              aria-current={activeNav === 'projects' ? 'page' : undefined}
            >
              <Folder size={20} />
              <span className="ds-nav-page-switcher-item-label">
                {t('Projects')}
              </span>
            </a>
          </li>
          <li>
            <a
              href="/library"
              className={classnames('ds-nav-page-switcher-item', {
                active: activeNav === 'library',
              })}
              aria-current={activeNav === 'library' ? 'page' : undefined}
            >
              <BookOpenText size={20} />
              <span className="ds-nav-page-switcher-item-label">
                {t('Library')}
              </span>
            </a>
          </li>
          <li>
            <a
              href="/templates"
              className={classnames('ds-nav-page-switcher-item', {
                active: activeNav === 'templates',
              })}
              aria-current={activeNav === 'templates' ? 'page' : undefined}
            >
              <SquaresFour size={20} />
              <span className="ds-nav-page-switcher-item-label">
                {t('templates')}
              </span>
            </a>
          </li>
          {showAdminNav && (
            <OLDropdown
              as="li"
              role="none"
              className="ds-nav-dropdown"
              align="end"
              onToggle={nextShow => {
                if (nextShow) {
                  sendMB('menu-expand', {
                    item: 'admin',
                    location: 'sidebar',
                  })
                }
              }}
            >
              <OLDropdownToggle
                role="menuitem"
                className="ds-nav-page-switcher-item"
              >
                <Shield size={20} />
                <span className="ds-nav-page-switcher-item-label">
                  Admin
                </span>
                <MaterialIcon type="more_vert" />
              </OLDropdownToggle>
              <OLDropdownMenu
                popperConfig={{
                  modifiers: [{ name: 'offset', options: { offset: [0, 5] } }],
                }}
              >
                <AdminMenuItems
                  canDisplayAdminMenu={canDisplayAdminMenu}
                  canDisplayAdminRedirect={canDisplayAdminRedirect}
                  canDisplayProjectUrlLookup={canDisplayProjectUrlLookup}
                  canDisplaySplitTestMenu={canDisplaySplitTestMenu}
                  canDisplaySurveyMenu={canDisplaySurveyMenu}
                  canDisplayScriptLogMenu={canDisplayScriptLogMenu}
                  canDisplayLlmAdminMenu={canDisplayLlmAdminMenu}
                  canDisplayInstanceStats={canDisplayInstanceStats}
                  adminUrl={adminUrl}
                />
              </OLDropdownMenu>
            </OLDropdown>
          )}
          {helpItem && (
            <OLDropdown
              as="li"
              role="none"
              className="ds-nav-dropdown"
              align="end"
              onToggle={show => {
                if (show) {
                  sendMB('menu-expand', { item: 'help', location: 'sidebar' })
                }
              }}
            >
              <OLDropdownToggle
                role="menuitem"
                className="ds-nav-page-switcher-item"
              >
                <Question size={20} />
                <span className="ds-nav-page-switcher-item-label">
                  {t('help')}
                </span>
                <MaterialIcon type="more_vert" />
              </OLDropdownToggle>
              <OLDropdownMenu
                popperConfig={{
                  modifiers: [{ name: 'offset', options: { offset: [0, 5] } }],
                }}
              >
                <NavDropdownMenuItems
                  dropdown={helpItem.dropdown}
                  showContactUsModal={showContactUsModal}
                  location="sidebar"
                />
              </OLDropdownMenu>
            </OLDropdown>
          )}
          {sessionUser && (
            <OLDropdown
              as="li"
              role="none"
              className="ds-nav-dropdown"
              align="end"
              onToggle={show => {
                if (show) {
                  sendMB('menu-expand', {
                    item: 'account',
                    location: 'sidebar',
                  })
                  onAccountOpen?.()
                }
              }}
            >
              <OLDropdownToggle
                ref={accountRef}
                role="menuitem"
                className="ds-nav-page-switcher-item"
              >
                <User size={20} />
                <span className="ds-nav-page-switcher-item-label">
                  {t('Account')}
                </span>
                <MaterialIcon type="more_vert" />
              </OLDropdownToggle>
              <OLDropdownMenu
                popperConfig={{
                  modifiers: [{ name: 'offset', options: { offset: [0, 5] } }],
                }}
              >
                <AccountMenuItems
                  sessionUser={sessionUser}
                  showSubscriptionLink={showSubscriptionLink}
                  showThemeToggle={showThemeToggle}
                />
              </OLDropdownMenu>
            </OLDropdown>
          )}
        </ul>
      </nav>
      <div className="ds-nav-ds-name" translate="no">
        {dsNameLink ? (
          <a href={dsNameLink}>{dsName ?? 'Digital Science'}</a>
        ) : (
          <span>{dsName ?? 'Digital Science'}</span>
        )}
      </div>
      <UserProvider>{contactUsModal}</UserProvider>
    </>
  )
}
