import '@/react'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { createRoot } from 'react-dom/client'
import { DsNavRail } from '@/shared/components/sidebar/ds-nav-rail'
import { ThemedPageSync } from '@/shared/components/sidebar/ds-nav-page-shell'
import { attachDomTabsetRail } from '@/shared/components/sidebar/rail-switcher-entries'
import '@/features/bookmarkable-tab'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'

// The /admin page content is server-rendered pug; only the ds-nav sidebar rail
// is React here. Importing '@/react' mounts the site navbar (header-footer) as
// a side effect; the rail mounts into the pug-provided placeholder beside the
// server-rendered main content.
// owner review 2026-12-22 (A/C): the rail switcher replaces the top tab strip
document.body.classList.add('ol-rail-replaces-tabs')
attachDomTabsetRail(
  '.ol-tabs[data-ol-bookmarkable-tabset] ul.nav-tabs',
  undefined,
  'Sections',
  {
    'open-sockets': 'hub',
    'open-close-editor': 'edit_note',
    'privileges-matrix': 'grid_on',
    tpds: 'cloud_sync',
    'debug-projects': 'bug_report',
  }
)

const rail = document.getElementById('ds-nav-rail-mount')
if (rail) {
  // ThemedPageSync needs the providers DsNavRail mounts internally;
  // nesting an outer pair of them here keeps the hook in-context.
  createRoot(rail).render(
    <SplitTestProvider>
      <UserSettingsProvider>
        <ThemedPageSync />
        <DsNavRail />
      </UserSettingsProvider>
    </SplitTestProvider>
  )
}