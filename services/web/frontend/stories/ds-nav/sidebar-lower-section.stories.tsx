import { Meta } from '@storybook/react-webpack5'
import { SidebarLowerSection } from '@/shared/components/sidebar/sidebar-lower-section'

/**
 * Coverage for the ds-nav sidebar lower section (unified nav: projects /
 * library / templates / admin / help / account), added 2026-12-20 — the
 * component post-dates the last storybook update (2026-06-26).
 */
const meta: Meta<typeof SidebarLowerSection> = {
  title: 'DsNav / Sidebar Lower Section',
  component: SidebarLowerSection,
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
      return <Story />
    },
  ],
}

export const Unified = {} as any

export default meta