import { Meta } from '@storybook/react-webpack5'
import ActionsManageTemplate from '@modules/template-gallery/frontend/js/components/actions-manage-template'
import MenubarManageTemplate from '@modules/template-gallery/frontend/js/components/menubar-manage-template'
import { ReactContextRoot } from '@/features/ide-react/context/react-context-root'
import { UserProvider } from '@/shared/context/user-context'

/**
 * Coverage for the template-gallery surfaces, added 2026-12-21 — these
 * post-date the last storybook update (2026-06-26).
 */
const meta: Meta = {
  title: 'Templates / Gallery',
  decorators: [
    Story => {
      window.metaAttributesCache.set('ol-showTemplatesServerPro', true)
      window.metaAttributesCache.set('ol-user', {
        email: 'storybook@example.com',
        name: 'Storybook',
      })
      return (
        <UserProvider>
          <ReactContextRoot>
            <Story />
          </ReactContextRoot>
        </UserProvider>
      )
    },
  ],
}

export default meta

export const ActionsManageTemplateStory = () => <ActionsManageTemplate />

export const MenubarManageTemplateStory = () => <MenubarManageTemplate />