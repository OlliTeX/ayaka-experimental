import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import CommandDropdown from '@/features/ide-react/components/toolbar/command-dropdown'
import { useCommandProvider } from '@/features/ide-react/hooks/use-command-provider'
import { MenuBar } from '@/shared/components/menu-bar/menu-bar'
import { EditorProviders } from '../../../../helpers/editor-providers'

function Commands() {
  useCommandProvider(
    () => [
      { id: 'download', label: 'Download', href: '/download/output.pdf' },
      { id: 'action', label: 'Action', handler: () => {} },
    ],
    [],
  )
  return null
}

describe('<CommandDropdown /> command links', function () {
  it('opens command links in a new tab without adding target to actions', async function () {
    window.metaAttributesCache.set('ol-preventCompileOnLoad', true)

    render(
      <EditorProviders>
        <Commands />
        <MenuBar id="toolbar-menu-bar">
          <CommandDropdown
            id="file"
            title="File"
            menu={[{ id: 'section', children: ['download', 'action'] }]}
          />
        </MenuBar>
      </EditorProviders>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'File' }))

    const link = await screen.findByRole('menuitem', { name: 'Download' })
    expect(link.getAttribute('href')).to.equal('/download/output.pdf')
    expect(link.getAttribute('target')).to.equal('_blank')
    expect(link.getAttribute('rel')).to.equal('noreferrer')

    const action = screen.getByRole('menuitem', { name: 'Action' })
    expect(action.hasAttribute('target')).to.equal(false)
    expect(action.hasAttribute('rel')).to.equal(false)
  })
})
