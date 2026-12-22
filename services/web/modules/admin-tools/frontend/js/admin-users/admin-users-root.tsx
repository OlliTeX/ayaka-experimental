import { useTranslation } from 'react-i18next'
import { TabContainer, TabContent, TabPane } from 'react-bootstrap'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useBookmarkableTabSet from '@/shared/hooks/use-bookmarkable-tabset'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import UsersPage from './components/users-page'

// Laid out like account settings: the site navbar, then the content in the
// same centred column.
function AdminUsersTabs() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useBookmarkableTabSet('users')
  // owner review 2026-12-22 r2 (B): the strip becomes the rail switcher
  useRailSwitcherEntries([{ id: 'users', label: t('user_administration') }], 'users', () => undefined)

  return (
    <TabContainer activeKey={activeTab} onSelect={setActiveTab}>
      <TabContent>
        <TabPane eventKey="users">
          <UsersPage />
        </TabPane>
      </TabContent>
    </TabContainer>
  )
}

function AdminUsersRoot() {
  const { isReady } = useWaitForI18n()
  if (!isReady) return null

  return (
    <div className="container-fluid admin-panel-container">
      <OLRow>
        <OLCol xl={{ span: 10, offset: 1 }}>
          <AdminUsersTabs />
        </OLCol>
      </OLRow>
    </div>
  )
}

export default withErrorBoundary(AdminUsersRoot, () => (
  <GenericErrorBoundaryFallback />
))
