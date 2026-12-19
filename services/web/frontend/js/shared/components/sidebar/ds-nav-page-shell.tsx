import { type ReactNode } from 'react'
import getMeta from '@/utils/meta'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import { SidebarHeader } from '@/shared/components/sidebar/sidebar-header'
import {
  SidebarLowerSection,
  type SidebarLowerNavActive,
} from '@/shared/components/sidebar/sidebar-lower-section'

/**
 * Left-sidebar page shell for the ds-nav unification: user settings pages,
 * template gallery, admin tools. Renders the same sidebar anatomy as the
 * /library page (LibraryChrome): brand header (logo + site title) above the
 * unified sidebar-lower nav (Projects / Library / Templates / Admin / Help /
 * Account).
 *
 * Two layouts, selected by the body class `.ds-nav-sidebar-page` (set when the
 * view defines the `dsNavSidebar` pug local):
 *  - with the body class (user settings, admin): the top navbar becomes
 *    sticky and the rail is fixed below it, so the page keeps its usual body
 *    scrolling (hash anchors, fat footer) while the rail stays visible;
 *  - without it (template gallery): the shell root's ds-nav scope class makes
 *    it a 100dvh stacked page — the same app layout as /project. Pass the
 *    page's navbar as `header` so it sits above the wrapper row, exactly like
 *    the /project page does.
 */
export function DsNavPageShell({
  header,
  children,
}: {
  /** Top bar rendered above the sidebar/content row (e.g. the React navbar). */
  header?: ReactNode
  children: ReactNode
}) {
  const { dsNavActiveNav } = getMeta('ol-navbar')

  return (
    // The shell renders its own rail components, which consume context that
    // page entries may not provide around them (the sidebar logo uses
    // useSplitTestContext via useActiveOverallTheme; the theme toggle uses
    // useUserSettingsContext). Provide both here so the shell is
    // self-contained; nesting an entry's own providers is harmless.
    <SplitTestProvider>
      <UserSettingsProvider>
        <div className="project-ds-nav-page website-redesign">
          {header}
          <div className="project-list-wrapper">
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
            <div className="project-ds-nav-content-and-messages">
              <div className="project-ds-nav-content">
                {children}
              </div>
            </div>
          </div>
        </div>
      </UserSettingsProvider>
    </SplitTestProvider>
  )
}

/**
 * Gate used by page entries: wraps children in {@link DsNavPageShell} only on
 * pages that opted in via the `dsNavSidebar` pug local (surfaced as the
 * `dsNavSidebarPage` ol-navbar meta flag). All other pages render unchanged.
 */
export function MaybeDsNavSidebar({ children }: { children: ReactNode }) {
  const { dsNavSidebarPage } = getMeta('ol-navbar')

  if (!dsNavSidebarPage) {
    return <>{children}</>
  }

  return <DsNavPageShell>{children}</DsNavPageShell>
}

export default DsNavPageShell