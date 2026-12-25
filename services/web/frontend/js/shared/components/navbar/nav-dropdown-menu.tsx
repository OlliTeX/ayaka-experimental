import { type ReactNode, useCallback, useState } from 'react'
import {
  OLDropdown,
  OLDropdownToggle,
  OLDropdownMenu,
} from '@/shared/components/ol/ol-dropdown-menu'
import { CaretUp, CaretDown } from '@phosphor-icons/react'
import { useDsNavStyle } from '@/features/project-list/components/use-is-ds-nav'

// Owner r20: navbar dropdowns must be exclusive — opening one closes any other
// open navbar dropdown, instead of leaving several menus stacked open.
let closeActiveDropdown: (() => void) | null = null

export default function NavDropdownMenu({
  title,
  className,
  children,
  onToggle,
}: {
  title: string
  className?: string
  children: ReactNode
  onToggle?: (nextShow: boolean) => void
}) {
  const [show, setShow] = useState(false)
  const closeSelf = useCallback(() => setShow(false), [])
  const handleToggle = useCallback(
    (nextShow: boolean) => {
      if (nextShow) {
        const previous = closeActiveDropdown
        closeActiveDropdown = closeSelf
        if (previous) previous()
      } else {
        closeActiveDropdown = null
      }
      setShow(nextShow)
    },
    [closeSelf]
  )
  const dsNavStyle = useDsNavStyle()
  // Can't use a NavDropdown here because it's impossible to render the menu as
  // a <ul> element using NavDropdown
  const Caret = show ? CaretUp : CaretDown
  return (
    <OLDropdown
      as="li"
      role="none"
      align="end"
      className={className}
      show={show}
      onToggle={nextShow => {
        handleToggle(nextShow)
        onToggle?.(nextShow)
      }}
    >
      <OLDropdownToggle role="menuitem">
        {title}
        {dsNavStyle && <Caret weight="bold" className="ms-2" />}
      </OLDropdownToggle>
      <OLDropdownMenu>{children}</OLDropdownMenu>
    </OLDropdown>
  )
}
