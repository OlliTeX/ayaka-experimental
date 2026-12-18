import type { DefaultNavbarMetadata } from '@/shared/components/types/default-navbar-metadata'
import NavDropdownMenu from '@/shared/components/navbar/nav-dropdown-menu'
import AdminMenuItems from '@/shared/components/navbar/admin-menu-items'
import { useSendProjectListMB } from '@/features/project-list/components/project-list-events'

export default function AdminMenu({
  canDisplayAdminMenu,
  canDisplayAdminRedirect,
  canDisplayProjectUrlLookup,
  canDisplaySplitTestMenu,
  canDisplaySurveyMenu,
  canDisplayScriptLogMenu,
  canDisplayLlmAdminMenu,
  canDisplayInstanceStats,
  adminUrl,
}: Pick<
  DefaultNavbarMetadata,
  | 'canDisplayAdminMenu'
  | 'canDisplayAdminRedirect'
  | 'canDisplayProjectUrlLookup'
  | 'canDisplaySplitTestMenu'
  | 'canDisplaySurveyMenu'
  | 'canDisplayScriptLogMenu'
  | 'canDisplayLlmAdminMenu'
  | 'canDisplayInstanceStats'
  | 'adminUrl'
>) {
  const sendProjectListMB = useSendProjectListMB()
  return (
    <NavDropdownMenu
      title="Admin"
      onToggle={nextShow => {
        if (nextShow) {
          sendProjectListMB('menu-expand', {
            item: 'admin',
            location: 'top-menu',
          })
        }
      }}
    >
      <AdminMenuItems
        canDisplayAdminMenu={canDisplayAdminMenu}
        canDisplayAdminRedirect={canDisplayAdminRedirect}
        canDisplayProjectUrlLookup={canDisplayProjectUrlLookup}
        canDisplaySplitTestMenu={canDisplaySplitTestMenu}
        canDisplaySurveyMenu={canDisplaySurveyMenu}
        canDisplayScriptLogMenu={canDisplayScriptLogMenu}
        canDisplayLlmAdminMenu={canDisplayLlmAdminMenu}
        canDisplayInstanceStats={canDisplayInstanceStats}
        adminUrl={adminUrl}
      />
    </NavDropdownMenu>
  )
}