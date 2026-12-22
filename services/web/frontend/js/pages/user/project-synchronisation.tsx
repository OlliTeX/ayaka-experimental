import { renderInReactLayout } from '@/react'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { ProjectSynchronisationSection } from '@/features/settings/components/linking-section'
import { UserProvider } from '@/shared/context/user-context'

// owner review 2026-12-22 r2 (G): project synchronisation moved out of the
// /user/settings switcher into its own page (Account dropdown item)
renderInReactLayout('project-synchronisation-page-root', () => (
  <UserProvider>
    <ProjectSynchronisationSection />
  </UserProvider>
))
