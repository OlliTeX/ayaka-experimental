import { useTranslation } from 'react-i18next'
import { TabContainer, TabContent, TabPane } from 'react-bootstrap'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useBookmarkableTabSet from '@/shared/hooks/use-bookmarkable-tabset'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import { getOptions } from '../admin-users/meta'
import ProjectsList from '../shared/projects-list'
import TemplatesList from './templates-list'

// /admin/project (the core navbar's "Project/Object Lookup"), on the user
// list's layout: every project of the site, the list of a user's Projects tab
// with an Owner column, and the templates while the template gallery is on
function AdminProjectsTabs() {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useBookmarkableTabSet('projects')
  const { templatesEnabled } = getOptions()
  const railEntries = [
    { id: 'projects', label: t('projects'), icon: 'folder' },
    ...(templatesEnabled ? [{ id: 'templates', label: t('templates'), icon: 'library_books' }] : []),
  ]
  // owner review 2026-12-22 (H1): sections live in the ds-nav rail, not in a tab strip
  useRailSwitcherEntries(railEntries, activeTab, setActiveTab)

  return (
    <>
      <div className="page-header">
        <h1 className="ds-page-header-title"><span className="material-symbols" aria-hidden="true">folder</span>{t('admin_projects_title')}</h1>
        <p className="ds-page-header-desc">{t('admin_projects_page_desc')}</p>
      </div>
      <div className="page-content-card card">
        <div className="card-body">
      <TabContainer activeKey={activeTab} onSelect={setActiveTab}>
      <TabContent>
        <TabPane eventKey="projects">
          <ProjectsList
            url="/admin/projects/list"
            id="admin-projects"
            inUrl
            active={activeTab === 'projects'}
            placeholder={t('search_by_project_name_id_owner_or_link')}
          />
        </TabPane>
        {templatesEnabled && (
          <TabPane eventKey="templates">
            <TemplatesList active={activeTab === 'templates'} />
          </TabPane>
        )}
      </TabContent>
      </TabContainer>
        </div>
      </div>
    </>
  )
}

function AdminProjectsRoot() {
  const { isReady } = useWaitForI18n()
  if (!isReady) return null

  return (
    <div className="container-fluid admin-panel-container">
          <AdminProjectsTabs />
    </div>
  )
}

export default withErrorBoundary(AdminProjectsRoot, () => (
  <GenericErrorBoundaryFallback />
))
