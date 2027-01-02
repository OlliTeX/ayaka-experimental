import { useTranslation } from 'react-i18next'
import classnames from 'classnames'
import { Trash } from '@phosphor-icons/react'
import SidebarFilters from './sidebar-filters'
import AddAffiliation, { useAddAffiliation } from '../add-affiliation'
import { usePersistedResize } from '@/shared/hooks/use-resize'
import { useScrolled } from '@/features/project-list/components/sidebar/use-scroll'
import { useDropdownClipRelease } from '@/shared/hooks/use-dropdown-clip-release'
import { SurveyWidgetDsNav } from '@/features/project-list/components/survey-widget-ds-nav'
import { SidebarLowerSection } from '@/shared/components/sidebar/sidebar-lower-section'
import { SidebarHeader } from '@/shared/components/sidebar/sidebar-header'
import { useProjectListContext } from '@/features/project-list/context/project-list-context'
import { ActivePage } from '../../util/navigation-state'

function SidebarDsNav({
  activePage,
  trashActive = false,
}: {
  activePage: ActivePage

  /**
   * Whether the trash is active. This is only relevant when the active page is
   * "library" as which project page is active is determined by the selected filter.
   */
  trashActive?: boolean
}) {
  useDropdownClipRelease()
  const { t } = useTranslation()
  const { show: showAddAffiliationWidget } = useAddAffiliation()
  const { filter, selectedTagId, selectFilter } = useProjectListContext()
  const isTrashActive =
    activePage === 'library'
      ? trashActive
      : selectedTagId === undefined && filter === 'trashed'
  const { mousePos, getHandleProps, getTargetProps } = usePersistedResize({
    name: 'project-sidebar',
  })
  const { containerRef, scrolledUp } = useScrolled()

  const trashItemClassName = classnames('ds-nav-page-switcher-item', {
    active: isTrashActive,
  })
  const trashItemContent = (
    <>
      <Trash size={20} />
      <span className="ds-nav-page-switcher-item-label">{t('trash')}</span>
    </>
  )
  // owner review 2026-12-22 r9 (C): the trash view defaults to the location the
  // user is navigating from: the library trash when on the library, the project
  // trash everywhere else. It renders in the filter list (below Archived), not
  // in the lower page-switcher section.
  const trashItem =
    activePage === 'library' ? (
      <li>
        <a
          href="/library/trashed"
          className={trashItemClassName}
          aria-current={isTrashActive ? 'page' : undefined}
        >
          {trashItemContent}
        </a>
      </li>
    ) : (
      <li>
        <button
          type="button"
          className={trashItemClassName}
          aria-current={isTrashActive ? 'page' : undefined}
          onClick={() => selectFilter('trashed')}
        >
          {trashItemContent}
        </button>
      </li>
    )

  return (
    <div
      className="project-list-sidebar-wrapper-react d-none d-md-flex"
      {...getTargetProps({
        style: {
          ...(mousePos?.x && { flexBasis: `${mousePos.x}px` }),
        },
      })}
    >
      <SidebarHeader />
      <nav
        className="flex-grow flex-shrink"
        aria-label={t('project_categories_tags')}
      >
        <div
          className="project-list-sidebar-scroll"
          ref={containerRef}
          data-testid="project-list-sidebar-scroll"
        >
          <SidebarFilters activePage={activePage} trashNode={trashItem} />
          {showAddAffiliationWidget && <hr />}
          <AddAffiliation location="dashboard" />
        </div>
      </nav>
      <div
        className={classnames(
          'ds-nav-sidebar-lower',
          scrolledUp && 'show-shadow'
        )}
      >
        <SidebarLowerSection
          showThemeToggle
          activeNav={
            activePage === 'library' && !trashActive ? 'library' : 'projects'
          }
        >
          <div className="project-list-sidebar-survey-wrapper">
            <SurveyWidgetDsNav />
          </div>
        </SidebarLowerSection>
      </div>
      <div
        {...getHandleProps({
          style: {
            position: 'absolute',
            zIndex: 1,
            top: 0,
            right: '-2px',
            height: '100%',
            width: '4px',
          },
        })}
      />
    </div>
  )
}

export default SidebarDsNav
