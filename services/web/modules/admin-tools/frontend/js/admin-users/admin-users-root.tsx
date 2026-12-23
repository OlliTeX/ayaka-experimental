import { useTranslation } from 'react-i18next'
import { TabContainer, TabContent, TabPane } from 'react-bootstrap'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useBookmarkableTabSet from '@/shared/hooks/use-bookmarkable-tabset'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import UsersPage from './components/users-page'

// Laid out like account settings: the site navbar, then the content in the
// same centred column.
function AdminUsersTabs() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useBookmarkableTabSet('users')
  // owner review 2026-12-22 r2 (B): the strip becomes the rail switcher
  useRailSwitcherEntries([{ id: 'users', label: t('user_administration'), icon: 'group' }], 'users', () => undefined)

  return (
    <div className="page-content-card card">
        <div className="card-body">
      <TabContainer activeKey={activeTab} onSelect={setActiveTab}>
      <TabContent>
        <TabPane eventKey="users">
          <UsersPage />
        </TabPane>
      </TabContent>
    </TabContainer>
        </div>
      </div>
  )
}

function AdminUsersRoot() {
  const { t } = useTranslation()
  const { isReady } = useWaitForI18n()
  if (!isReady) return null

  return (
    <div className="container-fluid admin-panel-container">
      <div className="page-header">
        <h1 className="ds-page-header-title"><span className="material-symbols" aria-hidden="true">group</span>{t('user_administration')}</h1>
        <p className="ds-page-header-desc">{t('user_administration_page_desc')}</p>
      </div>
      <AdminUsersTabs />
    </div>
  )
}

export default withErrorBoundary(AdminUsersRoot, () => (
  <GenericErrorBoundaryFallback />
))
