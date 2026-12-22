import { renderInReactLayout } from '@/react'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { ReferenceManagersSection } from '@/features/settings/components/linking-section'
import { UserProvider } from '@/shared/context/user-context'

// owner review 2026-12-22 r2 (G): reference managers moved out of the
// /user/settings switcher into their own page (Account dropdown item)
renderInReactLayout('reference-managers-page-root', () => (
  <UserProvider>
    <ReferenceManagersSection />
  </UserProvider>
))
