import { renderInReactLayout } from '@/react'
import { useTranslation } from 'react-i18next'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { ReferenceManagersSection } from '@/features/settings/components/linking-section'
import { UserProvider } from '@/shared/context/user-context'

// owner review 2026-12-22 r2 (G): reference managers moved out of the
// /user/settings switcher into their own page (Account dropdown item)
function ReferenceManagersPage() {
  const { t } = useTranslation()
  return (
    <div>
      <div className="page-header">
        <h1>{t('reference_managers')}</h1>
      </div>
  <UserProvider>
    <ReferenceManagersSection />
  </UserProvider>
    </div>
  )
}

renderInReactLayout('reference-managers-page-root', () => (
  <UserProvider>
    <ReferenceManagersPage />
  </UserProvider>
))
