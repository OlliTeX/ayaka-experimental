import type {
  NavbarItemData,
  NavbarSessionUser,
} from '@/shared/components/types/navbar'

export type DefaultNavbarMetadata = {
  customLogo?: string
  customLogoDark?: string
  title?: string
  dsName?: string
  dsNameLink?: string
  canDisplayAdminMenu: boolean
  canDisplayAdminRedirect: boolean
  canDisplayProjectUrlLookup: boolean
  canDisplaySplitTestMenu: boolean
  canDisplaySurveyMenu: boolean
  canDisplayScriptLogMenu: boolean
  canDisplayInstanceStats: boolean
  canDisplayLlmAdminMenu?: boolean
  enableUpgradeButton: boolean
  suppressNavbarRight: boolean
  suppressNavContentLinks: boolean
  /**
   * Page is part of the ds-nav restructure scope: shows the mobile-only menu
   * button (opens the unified sidebar-lower nav drawer) in the top navbar.
   */
  dsNavMobileMenu?: boolean
  /** Which unified sidebar-lower nav item is the current page. */
  dsNavActiveNav?: string
  /**
   * Page view opted into the ds-nav sidebar (dsNavSidebar pug local): the
   * body gets .ds-nav-sidebar-page (sticky navbar + fixed rail) and React
   * pages mounted via renderInReactLayout get the DsNavPageShell sidebar.
   */
  dsNavSidebarPage?: boolean
  showCloseIcon?: boolean
  showSubscriptionLink: boolean
  showSignUpLink: boolean
  currentUrl: string
  sessionUser?: NavbarSessionUser
  adminUrl?: string
  items: NavbarItemData[]
}
