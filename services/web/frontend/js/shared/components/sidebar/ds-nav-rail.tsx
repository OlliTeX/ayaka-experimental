import getMeta from '@/utils/meta'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import { SidebarHeader } from '@/shared/components/sidebar/sidebar-header'
import {
  SidebarLowerSection,
  type SidebarLowerNavActive,
} from '@/shared/components/sidebar/sidebar-lower-section'

/**
 * The ds-nav sidebar rail: brand header (logo + site title) above the unified
 * sidebar-lower nav. Self-contained — it provides the two contexts its own
 * components consume (the logo's theme hook needs SplitTestProvider, the theme
 * toggle needs UserSettingsProvider), so it can be mounted standalone on
 * server-rendered pages as well as inside DsNavPageShell.
 */
export function DsNavRail() {
  const { dsNavActiveNav } = getMeta('ol-navbar')

  return (
    <SplitTestProvider>
      <UserSettingsProvider>
        <div className="project-list-sidebar-wrapper-react d-none d-md-flex">
          <SidebarHeader />
          <nav className="flex-grow flex-shrink" aria-hidden="true" />
          <div className="ds-nav-sidebar-lower">
            <SidebarLowerSection
              showThemeToggle
              activeNav={dsNavActiveNav as SidebarLowerNavActive | undefined}
            />
          </div>
        </div>
      </UserSettingsProvider>
    </SplitTestProvider>
  )
}

export default DsNavRail