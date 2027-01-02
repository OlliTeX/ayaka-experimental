import { useRef } from 'react'
import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  OLDropdown,
  OLDropdownItem,
  OLDropdownMenu,
  OLDropdownToggle,
} from '@/shared/components/ol/ol-dropdown-menu'

function Menu({ onSelectItem }: { onSelectItem?: () => void }) {
  return (
    <OLDropdown>
      <OLDropdownToggle id="menu-toggle">Menu</OLDropdownToggle>
      <OLDropdownMenu>
        <OLDropdownItem onClick={onSelectItem}>Do something</OLDropdownItem>
      </OLDropdownMenu>
    </OLDropdown>
  )
}

function MenuMovingFocus() {
  const inputRef = useRef<HTMLInputElement>(null)

  return (
    <>
      <Menu onSelectItem={() => inputRef.current?.focus()} />
      <label htmlFor="target">Target</label>
      <input id="target" ref={inputRef} />
    </>
  )
}

describe('<OLDropdown /> focus management', function () {
  it('returns focus to the toggle after selecting a menu item', async function () {
    render(<Menu />)
    const toggle = screen.getByRole('button', { name: 'Menu' })
    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Do something' }))

    await waitFor(() => expect(document.activeElement).to.equal(toggle))
  })

  it('leaves focus where the selected menu item moved it', async function () {
    render(<MenuMovingFocus />)
    fireEvent.click(screen.getByRole('button', { name: 'Menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Do something' }))

    await waitFor(() =>
      expect(document.activeElement).to.equal(screen.getByLabelText('Target'))
    )
  })
})
