import '@/react'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { createRoot } from 'react-dom/client'
import { DsNavRail } from '@/shared/components/sidebar/ds-nav-rail'

// The /admin page content is server-rendered pug; only the ds-nav sidebar rail
// is React here. Importing '@/react' mounts the site navbar (header-footer) as
// a side effect; the rail mounts into the pug-provided placeholder beside the
// server-rendered main content.
const rail = document.getElementById('ds-nav-rail-mount')
if (rail) {
  createRoot(rail).render(<DsNavRail />)
}