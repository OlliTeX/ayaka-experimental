import * as React from 'react'
import { Meta } from '@storybook/react-webpack5'
// Module scope: installed before any story render, so the component's
// mount-time fetches are mocked too (a useEffect would run too late).
const origFetch = window.fetch
window.fetch = async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (url.includes('/storybook') || url.includes('webpack_hmr')) {
    return origFetch(input as any, init)
  }
  // List-shaped endpoints must yield arrays (consumers call payload.filter).
  const body = /emails|entries|list|users|projects|notifications|affiliations/.test(url)
    ? []
    : {}
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}
const withMockAppFetch = (Story: React.FC) => <Story />
import AccountInfoSection from '@/features/settings/components/account-info-section'
import EmailsSection from '@/features/settings/components/emails-section'
import SecuritySection from '@/features/settings/components/security-section'
import { UserProvider } from '@/shared/context/user-context'

/**
 * Coverage for the user-settings sections, added 2026-12-20 — the sections
 * post-date the last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Settings / User Settings Sections',
  decorators: [
    withMockAppFetch,
    Story => {
      window.metaAttributesCache.set('ol-ExposedSettings', {
        appName: 'Overleaf',
        hasAffiliationsFeature: true,
      })
      window.metaAttributesCache.set('ol-shouldAllowEditingDetails', true)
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

export const AccountInfo = () => <AccountInfoSection />

export const Emails = () => <EmailsSection />

export const Security = () => <SecuritySection />

export default meta