import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TabContainer, TabContent, TabPane } from 'react-bootstrap'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useBookmarkableTabSet from '@/shared/hooks/use-bookmarkable-tabset'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
import UserActions from '../admin-users/components/user-actions'
import { StatusBadge } from '../admin-users/components/users-table'
import { getAdminUser } from './meta'
import AccountTab from './tabs/account-tab'
import ProjectsTab from './tabs/projects-tab'
import FeaturesTab from './tabs/features-tab'
import IntegrationsTab from './tabs/integrations-tab'
import AuditLogTab from './tabs/audit-log-tab'
import SessionsTab from './tabs/sessions-tab'

// Same layout as the user list: the site navbar, the centred column, one row
// of tabs on top
function AdminUserPage() {
  const { t } = useTranslation()
  // the account form updates the header after a save
  const [user, setUser] = useState(() => getAdminUser().user)
  const [activeTab, setActiveTab] = useBookmarkableTabSet('account')
  // the header's pencil opens the form of the tab, so it shows on the tabs
  // that have one; each tab keeps its own edit mode
  const [editingTab, setEditingTab] = useState<string | null>(null)
  const editableTabs = ['account', 'features']
  const formProps = (key: string) => ({
    user,
    onSaved: setUser,
    editing: editingTab === key,
    onEditingChange: (editing: boolean) => setEditingTab(editing ? key : null),
  })
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ')

  const auditLogTab = {
    key: 'audit-logs',
    label: t('audit_logs'),
    content: (
      <AuditLogTab
        active={activeTab === 'audit-logs'}
        url={`/admin/user/${user.id}/audit-log/list`}
        self={{ id: user.id, email: user.email }}
      />
    ),
  }
  const tabs = user.deleted
    ? [
        { key: 'account', label: t('account'), content: <AccountTab {...formProps('account')} /> },
        auditLogTab,
      ]
    : [
        { key: 'account', label: t('account'), content: <AccountTab {...formProps('account')} /> },
        { key: 'projects', label: t('projects'), content: <ProjectsTab active={activeTab === 'projects'} /> },
        { key: 'features', label: t('features'), content: <FeaturesTab {...formProps('features')} /> },
        {
          key: 'integrations',
          label: t('integrations'),
          content: <IntegrationsTab />,
        },
        auditLogTab,
        { key: 'sessions', label: t('sessions'), content: <SessionsTab /> },
      ]

  const activeKey = tabs.some(tab => tab.key === activeTab) ? activeTab : tabs[0].key
  // owner review 2026-12-22 (B.1): sections live in the ds-nav rail, not in a tab strip
  useRailSwitcherEntries(tabs.map(tab => ({ id: tab.key, label: tab.label })), activeKey, setActiveTab)

  return (
    <>
      {/* page title as h1 (template: docs/ui-admin-page-template.md); the
          back link lives inside it so the row keeps its look */}
      <h1 className="admin-panel-back-h1">
        <a className="previous-page-link admin-panel-back" href="/admin/user">
          <i className="material-symbols material-symbols-rounded" aria-hidden="true">
            arrow_left_alt
          </i>
          <span>{t('user_administration')}</span>
        </a>
      </h1>
      <header className="admin-panel-user-header">
        <div>
          <div className="admin-panel-user-header-name">
            {name || user.email}
            <StatusBadge user={user} />
          </div>
          {name && <div className="admin-panel-muted">{user.email}</div>}
        </div>
        <UserActions user={user} onDone={action => {
            // after a purge the page is gone: back to the user list
            if (action.key === 'purge') {
              window.location.assign('/admin/user')
            } else {
              window.location.reload()
            }
          }} onEdit={
            editableTabs.includes(activeTab)
              ? () => setEditingTab(activeTab)
              : undefined
          }
          editDisabled={
            activeTab === 'features' && user.id === getAdminUser().sessionUserId
          } />
      </header>
      <TabContainer activeKey={activeKey} onSelect={setActiveTab}>
        <TabContent>
          {tabs.map(tab => (
            <TabPane key={tab.key} eventKey={tab.key}>
              {tab.content}
            </TabPane>
          ))}
        </TabContent>
      </TabContainer>
    </>
  )
}

function AdminUserRoot() {
  const { isReady } = useWaitForI18n()
  if (!isReady) return null

  return (
    <div className="container-fluid admin-panel-container">
      <OLRow>
        <OLCol xl={{ span: 10, offset: 1 }}>
          <AdminUserPage />
        </OLCol>
      </OLRow>
    </div>
  )
}

export default withErrorBoundary(AdminUserRoot, () => (
  <GenericErrorBoundaryFallback />
))
