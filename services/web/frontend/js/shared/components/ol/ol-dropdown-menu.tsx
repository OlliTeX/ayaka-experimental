import React, {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Dropdown,
  DropdownToggle,
  DropdownMenu,
  DropdownItem,
  DropdownDivider,
  DropdownHeader,
  Button,
} from 'react-bootstrap'
import type { DropdownProps } from 'react-bootstrap'
import type {
  OLDropdownProps,
  OLDropdownItemProps,
  OLDropdownToggleProps,
  OLDropdownMenuProps,
  OLDropdownDividerProps,
  OLDropdownHeaderProps,
} from '@/shared/components/types/dropdown-menu-props'
import MaterialIcon from '@/shared/components/material-icon'
import { fixedForwardRef } from '@/utils/react'
import classnames from 'classnames'

// Lets OLDropdownToggle register its presence with the parent OLDropdown so that
// OLDropdownMenu can know whether a toggle exists (and therefore whether Popper
// will run to position the menu).
type DropdownInternalContextValue = {
  registerToggle: () => () => void
  hasToggle: boolean
}
const DropdownInternalContext =
  createContext<DropdownInternalContextValue | null>(null)

function assignRef<T>(ref: React.ForwardedRef<T>, value: T | null) {
  if (typeof ref === 'function') {
    ref(value)
  } else if (ref) {
    ref.current = value
  }
}

// Mirrors focusUnlessInUseElsewhere in the source editor
function focusUnlessInUseElsewhere(
  toggle: HTMLElement,
  menu: HTMLElement | null
) {
  const active = toggle.ownerDocument.activeElement
  if (
    active &&
    active !== toggle.ownerDocument.body &&
    !menu?.contains(active)
  ) {
    return
  }
  toggle.focus()
}

// Owner r20: dropdowns opened from the navbar / drawer must be exclusive —
// opening one closes any other open OLDropdown, instead of leaving several
// menus stacked open. Opt out per instance by passing a controlled `show`.
let closeActiveDropdown: (() => void) | null = null

export function OLDropdown({
  children,
  show: controlledShow,
  onToggle,
  ...props
}: OLDropdownProps) {
  const [uncontrolledShow, setUncontrolledShow] = useState(false)
  const closeSelf = useCallback(() => setUncontrolledShow(false), [])
  const controlled = controlledShow !== undefined
  const handleToggle = useCallback<NonNullable<DropdownProps['onToggle']>>(
    (nextShow, meta) => {
      if (!controlled) {
        if (nextShow) {
          const previous = closeActiveDropdown
          closeActiveDropdown = closeSelf
          if (previous) previous()
        } else if (closeActiveDropdown === closeSelf) {
          closeActiveDropdown = null
        }
        setUncontrolledShow(nextShow)
      }
      onToggle?.(nextShow)
      if (
        !nextShow &&
        meta.source === 'select' &&
        toggleElementRef.current
      ) {
        focusUnlessInUseElsewhere(
          toggleElementRef.current,
          menuElementRef.current
        )
      }
    },
    [controlled, closeSelf, onToggle]
  )
  const [toggleCount, setToggleCount] = useState(0)
  const toggleElementRef = useRef<HTMLElement | null>(null)
  const menuElementRef = useRef<HTMLElement | null>(null)

  const registerToggle = useCallback(() => {
    setToggleCount(c => c + 1)
    return () => setToggleCount(c => c - 1)
  }, [])

  const value = useMemo(
    () => ({
      registerToggle,
      hasToggle: toggleCount > 0,
      toggleElementRef,
      menuElementRef,
    }),
    [registerToggle, toggleCount]
  )

  return (
    <DropdownInternalContext.Provider value={value}>
      <Dropdown
        {...props}
        show={controlled ? controlledShow : uncontrolledShow}
        onToggle={handleToggle}
      >
        {children}
      </Dropdown>
    </DropdownInternalContext.Provider>
  )
}

function OLDropdownItem(
  {
    active,
    children,
    className,
    description,
    leadingIcon,
    trailingIcon,
    ...props
  }: OLDropdownItemProps,
  ref: React.ForwardedRef<typeof DropdownItem>
) {
  let leadingIconComponent = null
  if (leadingIcon) {
    if (typeof leadingIcon === 'string') {
      leadingIconComponent = (
        <MaterialIcon
          className="dropdown-item-leading-icon"
          type={leadingIcon}
        />
      )
    } else {
      leadingIconComponent = (
        <span className="dropdown-item-leading-icon" aria-hidden="true">
          {leadingIcon}
        </span>
      )
    }
  }

  let trailingIconComponent = null
  if (trailingIcon) {
    if (typeof trailingIcon === 'string') {
      const trailingIconType = active ? 'check' : trailingIcon

      trailingIconComponent = (
        <MaterialIcon
          className="dropdown-item-trailing-icon"
          type={trailingIconType}
        />
      )
    } else {
      trailingIconComponent = (
        <span className="dropdown-item-trailing-icon" aria-hidden="true">
          {trailingIcon}
        </span>
      )
    }
  }

  return (
    <DropdownItem
      active={active}
      className={className}
      role="menuitem"
      {...props}
      ref={ref}
    >
      {leadingIconComponent}
      {description ? (
        <span className="dropdown-item-description-container">
          {children}
          <span className="dropdown-item-description">{description}</span>
        </span>
      ) : (
        children
      )}
      {trailingIconComponent}
    </DropdownItem>
  )
}

function EmptyLeadingIcon() {
  return <span className="dropdown-item-leading-icon-empty" />
}

const ForwardReferredOLDropdownItem = fixedForwardRef(OLDropdownItem, {
  EmptyLeadingIcon,
})

export { ForwardReferredOLDropdownItem as OLDropdownItem }

export const OLDropdownToggleCustom = forwardRef<
  HTMLButtonElement,
  React.ComponentProps<typeof Button>
>(({ children, className, ...props }, ref) => (
  <Button
    ref={ref}
    className={classnames('custom-toggle', className)}
    {...props}
  >
    {children}
    <MaterialIcon type="expand_more" />
  </Button>
))
OLDropdownToggleCustom.displayName = 'OLDropdownToggleCustom'

export const OLDropdownToggle = forwardRef<
  HTMLButtonElement,
  OLDropdownToggleProps
>((props, ref) => {
  const context = useContext(DropdownInternalContext)
  const registerToggle = context?.registerToggle
  const toggleElementRef = context?.toggleElementRef

  useLayoutEffect(() => registerToggle?.(), [registerToggle])

  const mergedRef = useCallback(
    (element: HTMLButtonElement | null) => {
      if (toggleElementRef) {
        toggleElementRef.current = element
      }
      assignRef(ref, element)
    },
    [ref, toggleElementRef]
  )

  return <DropdownToggle {...props} ref={mergedRef} />
})
OLDropdownToggle.displayName = 'OLDropdownToggle'

export const OLDropdownMenu = forwardRef<HTMLElement, OLDropdownMenuProps>(
  ({ as = 'ul', className, ...props }, ref) => {
    const context = useContext(DropdownInternalContext)
    const menuElementRef = context?.menuElementRef

    const mergedRef = useCallback(
      (element: HTMLElement | null) => {
        if (menuElementRef) {
          menuElementRef.current = element
        }
        assignRef(ref, element)
      },
      [ref, menuElementRef]
    )

    return (
      <DropdownMenu
        as={as}
        role="menu"
        className={classnames(className, {
          'dropdown-menu-popper': !!context?.hasToggle,
        })}
        {...props}
        ref={mergedRef}
      />
    )
  }
)
OLDropdownMenu.displayName = 'OLDropdownMenu'

export function OLDropdownDivider({
  as = 'li',
  ...props
}: OLDropdownDividerProps) {
  return <DropdownDivider as={as} {...props} />
}

export function OLDropdownHeader({
  as = 'li',
  ...props
}: OLDropdownHeaderProps) {
  return <DropdownHeader as={as} {...props} />
}
