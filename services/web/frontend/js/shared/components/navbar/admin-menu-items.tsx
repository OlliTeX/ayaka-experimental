import type { DefaultNavbarMetadata } from '@/shared/components/types/default-navbar-metadata'
import NavDropdownLinkItem from './nav-dropdown-link-item'

/**
 * The Admin dropdown item list, shared by the top navbar (AdminMenu) and the
 * ds-nav sidebar lower section, so both surfaces offer the same admin links.
 * Capability gating mirrors the top navbar's AdminMenu exactly.
 */
export function AdminMenuItems({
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
  return (
    <>
      {canDisplayAdminMenu ? (
        <>
          <NavDropdownLinkItem href="/admin">Manage Site</NavDropdownLinkItem>
          <NavDropdownLinkItem href="/admin/user">
            Manage Users
          </NavDropdownLinkItem>
          <NavDropdownLinkItem href="/admin/active-projects">
            Active Projects
          </NavDropdownLinkItem>
          {canDisplayLlmAdminMenu ? (
            <NavDropdownLinkItem href="/admin/llm/settings">
              Manage LLM
            </NavDropdownLinkItem>
          ) : null}
          <NavDropdownLinkItem href="/admin/messages">
            System Messages
          </NavDropdownLinkItem>
          {canDisplayInstanceStats ? (
            <NavDropdownLinkItem href="/admin/instance-stats">
              Instance Statistics
            </NavDropdownLinkItem>
          ) : null}
        </>
      ) : null}
      {canDisplayProjectUrlLookup ? (
        <NavDropdownLinkItem href="/admin/project">
          Project/Object Lookup
        </NavDropdownLinkItem>
      ) : null}
      {canDisplayAdminRedirect && adminUrl ? (
        <NavDropdownLinkItem href={adminUrl}>
          Switch to Admin
        </NavDropdownLinkItem>
      ) : null}
      {canDisplaySplitTestMenu ? (
        <NavDropdownLinkItem href="/admin/split-test">
          Manage Feature Flags
        </NavDropdownLinkItem>
      ) : null}
      {canDisplaySurveyMenu ? (
        <NavDropdownLinkItem href="/admin/survey">
          Manage Surveys
        </NavDropdownLinkItem>
      ) : null}
      {canDisplayScriptLogMenu ? (
        <NavDropdownLinkItem href="/admin/script-logs">
          View Script Logs
        </NavDropdownLinkItem>
      ) : null}
    </>
  )
}

export default AdminMenuItems