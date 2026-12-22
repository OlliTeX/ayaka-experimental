import { type ReactNode } from 'react'
import getMeta from '@/utils/meta'
import useThemedPage from '@/shared/hooks/use-themed-page'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import { DsNavRail } from '@/shared/components/sidebar/ds-nav-rail'

/**
 * Left-sidebar page shell for the ds-nav unification: user settings pages,
 * template gallery, admin tools. Renders the DsNavRail (brand header + unified
 * sidebar-lower nav) beside the page content.
 *
 * Two layouts, selected by the body class `.ds-nav-sidebar-page` (set when the
 * view defines the `dsNavSidebar` pug local):
 *  - with the body class (user settings, admin): the top navbar becomes sticky
 *    and the rail sticks below it while the page scrolls, so the rail is always
 *    visible and stationary; the top navbar is hidden from md upwards because
 *    the sidebar carries the branding and navigation (the navbar remains on
 *    mobile, where the rail is hidden and the drawer provides the nav);
 *  - without it (template gallery): the shell root's ds-nav scope class makes
 *    it a 100dvh stacked page — the same app layout as /project. Pass the
 *    page's navbar as `header` so it sits above the wrapper row.
 */
export function DsNavPageShell({
  header,
  children,
}: {
  /** Top bar rendered above the sidebar/content row (e.g. the React navbar). */
  header?: ReactNode
  children: ReactNode
}) {
  return (
    // Providers wrap the whole shell: the rail needs them, and page children
    // rendered inside the shell (e.g. the template gallery header) may consume
    // them too. DsNavRail also provides them for standalone mounting; nesting
    // is harmless.
    <SplitTestProvider>
      <UserSettingsProvider>
        <div className="project-ds-nav-page website-redesign ds-nav-hides-top-navbar">
          {header}
          <div className="project-list-wrapper">
            <DsNavRail />
            <div className="project-ds-nav-content-and-messages">
              <div className="project-ds-nav-content">
                {children}
              </div>
            </div>
          </div>
        </div>
        {/* useThemedPage consumes SplitTestProvider context, so it must run
            INSIDE the providers above, not in the shell function body. */}
        <ThemedPageSync />
      </UserSettingsProvider>
    </SplitTestProvider>
  )
}

/** Syncs the body theme with the user's overall theme setting (review C). */
export function ThemedPageSync() {
  useThemedPage()
  return null
}

/**
 * Gate used by page entries: wraps children in {@link DsNavPageShell} only on
 * pages that opted in via the `dsNavSidebar` pug local (surfaced as the
 * `dsNavSidebarPage` ol-navbar meta flag). All other pages render unchanged.
 */
export function MaybeDsNavSidebar({ children }: { children: ReactNode }) {
  const { dsNavSidebarPage } = getMeta('ol-navbar')

  if (!dsNavSidebarPage) {
    // Non-ds-nav page: provide the contexts useThemedPage consumes so the
    // body theme still follows the user setting (these page entries mount no
    // providers of their own; without this the theme hooks throw).
    return (
      <SplitTestProvider>
        <UserSettingsProvider>
          <ThemedPageSync />
          {children}
        </UserSettingsProvider>
      </SplitTestProvider>
    )
  }

  return <DsNavPageShell>{children}</DsNavPageShell>
}

export default DsNavPageShell