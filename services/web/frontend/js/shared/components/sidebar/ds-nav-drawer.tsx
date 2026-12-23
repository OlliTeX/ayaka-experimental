import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from '@phosphor-icons/react'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import {
  SidebarLowerSection,
  type SidebarLowerNavActive,
} from '@/shared/components/sidebar/sidebar-lower-section'
import { DsNavOverleafLogo } from '@/shared/components/sidebar/ds-nav-overleaf-logo'

/**
 * Mobile navigation drawer for the ds-nav restructure scope: the unified
 * sidebar-lower nav (Projects / Library / Templates / Admin / Help / Account)
 * as an overlay sheet. The sidebar itself is hidden below the md breakpoint
 * (d-none d-md-flex), so on mobile the top navbar's menu button dispatches
 * {@link DS_NAV_DRAWER_OPEN_EVENT} and this drawer renders the same
 * SidebarLowerSection content the desktop sidebar shows.
 */
export const DS_NAV_DRAWER_OPEN_EVENT = 'ol-ds-nav-drawer-open'

export function openDsNavDrawer(): void {
  window.dispatchEvent(new CustomEvent(DS_NAV_DRAWER_OPEN_EVENT))
}

const VALID_ACTIVE_NAV: SidebarLowerNavActive[] = [
  'projects',
  'library',
  'templates',
  'admin',
]

export function DsNavDrawer({
  activeNav,
}: {
  activeNav?: SidebarLowerNavActive
}) {
  const [open, setOpen] = useState(false)
  const { t } = useTranslation()

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener(DS_NAV_DRAWER_OPEN_EVENT, onOpen)
    return () => window.removeEventListener(DS_NAV_DRAWER_OPEN_EVENT, onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  return (
    <div
      className="ds-nav-page ds-nav-drawer-overlay d-md-none"
      role="dialog"
      aria-modal="true"
      aria-label={t('primary')}
      onClick={() => setOpen(false)}
    >
      <div
        className="ds-nav-drawer-panel"
        onClick={event => event.stopPropagation()}
      >
        <SplitTestProvider>
          <UserSettingsProvider>
            <div className="ds-nav-drawer-header">
              <DsNavOverleafLogo />
              <button
                type="button"
                className="ds-nav-drawer-close"
                aria-label={t('close', 'Close')}
                onClick={() => setOpen(false)}
              >
                <X size={20} />
              </button>
            </div>
            {/* Self-contained: the drawer mounts inside the top navbar's React
                root, whose providers may differ from the page's; provide the two
                contexts the lower-section components consume. The header logo is
                inside the providers too — it reads the overall theme, and pages
                like /user/settings or /admin do not wrap the navbar in a
                UserSettingsProvider of their own. */}
            <SidebarLowerSection
              showThemeToggle
              activeNav={
                activeNav && VALID_ACTIVE_NAV.includes(activeNav)
                  ? activeNav
                  : undefined
              }
            />
          </UserSettingsProvider>
        </SplitTestProvider>
      </div>
    </div>
  )
}

export default DsNavDrawer