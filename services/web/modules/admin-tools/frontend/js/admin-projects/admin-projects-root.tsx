import { useTranslation } from 'react-i18next'
import { TabContainer, TabContent, TabPane } from 'react-bootstrap'
import useWaitForI18n from '@/shared/hooks/use-wait-for-i18n'
import useBookmarkableTabSet from '@/shared/hooks/use-bookmarkable-tabset'
import { useRailSwitcherEntries } from '@/shared/components/sidebar/rail-switcher-entries'
import withErrorBoundary from '@/infrastructure/error-boundary'
import { GenericErrorBoundaryFallback } from '@/shared/components/generic-error-boundary-fallback'
import OLRow from '@/shared/components/ol/ol-row'
import OLCol from '@/shared/components/ol/ol-col'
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
    { id: 'projects', label: t('projects') },
    ...(templatesEnabled ? [{ id: 'templates', label: t('templates') }] : []),
  ]
  // owner review 2026-12-22 (H1): sections live in the ds-nav rail, not in a tab strip
  useRailSwitcherEntries(railEntries, activeTab, setActiveTab)

  return (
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
  )
}

function AdminProjectsRoot() {
  const { isReady } = useWaitForI18n()
  if (!isReady) return null

  return (
    <div className="container-fluid admin-panel-container">
      <OLRow>
        <OLCol xl={{ span: 10, offset: 1 }}>
          <AdminProjectsTabs />
        </OLCol>
      </OLRow>
    </div>
  )
}

export default withErrorBoundary(AdminProjectsRoot, () => (
  <GenericErrorBoundaryFallback />
))
