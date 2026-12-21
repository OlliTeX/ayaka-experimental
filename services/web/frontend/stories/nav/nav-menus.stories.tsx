import '../_early-fetch-mock'
import * as React from 'react'
import { Meta } from '@storybook/react-webpack5'
import { AdminMenuItems } from '@/shared/components/navbar/admin-menu-items'
import AccountMenuItems from '@/shared/components/navbar/account-menu-items'
import LoggedInItems from '@/shared/components/navbar/logged-in-items'
import LoggedOutItems from '@/shared/components/navbar/logged-out-items'
import { UserProvider } from '@/shared/context/user-context'
import { UserSettingsProvider } from '@/shared/context/user-settings-context'
import NavItemFromData from '@/shared/components/navbar/nav-item-from-data'
import NavDropdownMenu from '@/shared/components/navbar/nav-dropdown-menu'
import NavDropdownDivider from '@/shared/components/navbar/nav-dropdown-divider'
import NavDropdownLinkItem from '@/shared/components/navbar/nav-dropdown-link-item'

/**
 * Coverage for the navbar dropdown/menu components, added 2026-12-21 —
 * these post-date the last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Nav / Dropdown Menus',
  decorators: [
    Story => {
      window.metaAttributesCache.set('ol-navbar', {
        sessionUser: { email: 'storybook@example.com', name: 'Storybook' },
        items: [],
        canDisplayAdminMenu: true,
        canDisplayAdminRedirect: false,
        canDisplaySplitTestMenu: false,
        canDisplayProjectUrlLookup: false,
        canDisplaySurveyMenu: false,
        canDisplayScriptLogMenu: false,
        canDisplayLlmAdminMenu: false,
        canDisplayInstanceStats: false,
        adminUrl: '',
        showSubscriptionLink: false,
      })
      window.metaAttributesCache.set('ol-overallThemes', {
        dark: 'dark',
        light: 'light',
      })
      return <Story />
    },
  ],
}

export const AdminMenuItemsStory = (args: any) => (
  <AdminMenuItems {...args} canDisplayAdminMenu canDisplayLlmAdminMenu={false} />
)

export const AccountMenuItemsStory = (args: any) => (
  <UserSettingsProvider>
    <UserProvider>
      <AccountMenuItems
        {...args}
        sessionUser={{ email: 'storybook@example.com', name: 'Storybook' } as any}
        showSubscriptionLink={false}
      />
    </UserProvider>
  </UserSettingsProvider>
)

export const LoggedInItemsStory = (args: any) => (
  <LoggedInItems
    {...args}
    sessionUser={{ email: 'storybook@example.com', name: 'Storybook' } as any}
    showSubscriptionLink={false}
  />
)

export const LoggedOutItemsStory = (args: any) => <LoggedOutItems {...args} />

export const NavItemFromDataStory = (args: any) => (
  <NavItemFromData
    {...args}
    item={{ text: 'Story item', href: '#', only_when_logged_in: false } as any}
    showContactUsModal={() => {}}
  />
)

export const DropdownMenuStory = (args: any) => (
  <NavDropdownMenu {...args} title="Story menu">
    <NavDropdownLinkItem href="#story">A link</NavDropdownLinkItem>
    <NavDropdownDivider />
    <NavDropdownLinkItem href="#story-2">Another link</NavDropdownLinkItem>
  </NavDropdownMenu>
)

export default meta