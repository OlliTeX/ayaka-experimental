import { useTranslation } from 'react-i18next'
import classNames from 'classnames'
import {
  Filter,
  useProjectListContext,
} from '../../context/project-list-context'
import MaterialIcon from '@/shared/components/material-icon'
import TagsList from './tags-list'
import ProjectsFilterMenu from '../projects-filter-menu'
import { ActivePage } from '../../util/navigation-state'

type SidebarFilterProps = {
  filter: Filter
  text: React.ReactNode
  activePage: ActivePage
  icon?: React.ReactNode
}

export function SidebarFilter({
  filter,
  text,
  icon,
  activePage,
}: SidebarFilterProps) {
  const { selectFilter } = useProjectListContext()

  return (
    <ProjectsFilterMenu filter={filter} activePage={activePage}>
      {isActive => (
        <li className={isActive ? 'active' : ''}>
          <button
            className={classNames('sidebar-filter-button', {
              'sidebar-filter-button-with-icon': !!icon,
            })}
            type="button"
            onClick={() => selectFilter(filter)}
          >
            {icon && (
              <span className="icon">
                {typeof icon === 'string' ? <MaterialIcon type={icon} /> : icon}
              </span>
            )}
            {text}
          </button>
        </li>
      )}
    </ProjectsFilterMenu>
  )
}

export default function SidebarFilters({
  activePage,
  trashNode,
}: {
  activePage: ActivePage
  /** owner review 2026-12-22 r9 (C): the trash entry sits in the filter list,
   * directly below Archived projects, not in the lower page-switcher section */
  trashNode?: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <ul className="list-unstyled project-list-filters">
      {/* owner review 2026-12-23 r10 (R): "All Projects" leads the filter list */}
      <SidebarFilter
        activePage={activePage}
        filter="all"
        text={t('all_projects')}
        icon="grid_view"
      />
      <SidebarFilter
        activePage={activePage}
        filter="owned"
        text={t('your_projects')}
        icon="folder"
      />
      <SidebarFilter
        activePage={activePage}
        filter="shared"
        text={t('shared_with_you')}
        icon="group"
      />
      <SidebarFilter
        activePage={activePage}
        filter="archived"
        text={t('archived_projects')}
        icon="archive"
      />
      {trashNode}
      <li aria-hidden="true">
        <hr />
      </li>
      <TagsList />
    </ul>
  )
}
