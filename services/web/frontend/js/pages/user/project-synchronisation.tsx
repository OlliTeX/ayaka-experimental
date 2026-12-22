import { renderInReactLayout } from '@/react'
import '@/utils/meta'
import '@/utils/webpack-public-path'
import '@/infrastructure/error-reporter'
import '@/i18n'
import { ProjectSynchronisationSection } from '@/features/settings/components/linking-section'
import { useTranslation } from 'react-i18next'
import { UserProvider } from '@/shared/context/user-context'

// owner review 2026-12-22 r2 (G): project synchronisation moved out of the
// /user/settings switcher into its own page (Account dropdown item)
function ProjectSynchronisationPage() {
  const { t } = useTranslation()
  return (
    <div>
      <div className="page-header">
        <h1>{t('project_synchronisation')}</h1>
      </div>
      <ProjectSynchronisationSection />
    </div>
  )
}

renderInReactLayout('project-synchronisation-page-root', () => (
  <UserProvider>
    <ProjectSynchronisationPage />
  </UserProvider>
))
