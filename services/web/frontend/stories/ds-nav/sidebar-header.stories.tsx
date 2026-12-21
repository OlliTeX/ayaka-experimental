import { Meta } from '@storybook/react-webpack5'
import { SidebarHeader } from '@/shared/components/sidebar/sidebar-header'
import { DsNavOverleafLogo } from '@/shared/components/sidebar/ds-nav-overleaf-logo'
import { UserProvider } from '@/shared/context/user-context'

/**
 * Coverage for the ds-nav sidebar header (logo + title) and the overleaf
 * logo mark, added 2026-12-20 — both post-date the last storybook update
 * (2026-06-26).
 */
const meta: Meta = {
  title: 'DsNav / Sidebar Header',
  decorators: [
    Story => {
      window.metaAttributesCache.set('ol-navbar', {
        title: 'Overleaf Storybook',
        dsName: 'Digital Science',
        dsNameLink: '',
      })
      window.metaAttributesCache.set('ol-ExposedSettings', {
        appName: 'Overleaf',
      })
      window.metaAttributesCache.set('ol-user', {
        email: 'storybook@example.com',
        name: 'Storybook',
      })
      return (
        <UserProvider>
          <Story />
        </UserProvider>
      )
    },
  ],
}

export const Header = () => <SidebarHeader />

export const LogoMark = () => <DsNavOverleafLogo />

export default meta