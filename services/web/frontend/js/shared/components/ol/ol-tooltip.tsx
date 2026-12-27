import {
  cloneElement,
  createContext,
  useEffect,
  forwardRef,
  useId,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  OverlayTrigger,
  OverlayTriggerProps,
  Tooltip as BSTooltip,
  TooltipProps as BSTooltipProps,
} from 'react-bootstrap'
import { callFnsInSequence } from '@/utils/functions'
import {
  OLTooltipLabelWithShortcut,
  spokenShortcut,
} from './ol-tooltip-shortcut'

export const DEFAULT_DELAY_SHOW = 300
// Slightly lower value avoids flickering when an adjacent tooltip is shown before the previous one hides
const DEFAULT_DELAY_HIDE = 290

type Forbid<T, K extends keyof T> = Omit<T, K> & { [P in K]?: never }

type OverlayProps = Forbid<
  Omit<OverlayTriggerProps, 'overlay' | 'children'>,
  'show' | 'defaultShow' | 'onToggle'
>
type TooltipProps = Forbid<BSTooltipProps, 'id' | 'style' | 'children'>

// Lets an OLIconButton inside a tooltip skip its own default tooltip
export const OLTooltipContext = createContext(false)

const UpdatingTooltip = forwardRef<HTMLDivElement, BSTooltipProps>(
  ({ popper, children, show: _, ...props }, ref) => {
    useEffect(() => {
      popper?.scheduleUpdate?.()
    }, [children, popper])

    return (
      <BSTooltip ref={ref} {...props}>
        {children}
      </BSTooltip>
    )
  }
)
UpdatingTooltip.displayName = 'UpdatingTooltip'

// A label tooltip names its trigger; a description adds to the trigger's name
export type OLTooltipProps = {
  id: string
  overlayProps?: OverlayProps
  tooltipProps?: TooltipProps
  hidden?: boolean
  children: React.ReactElement
} & (
  | {
      type: 'label'
      description: string
      shortcut?: string
      shortcutBelowLabel?: boolean
    }
  | {
      type?: 'description'
      description: React.ReactNode
      // What screen readers announce on focus when the description is JSX.
      // Plain text only: Safari repeats text nested in hidden markup
      accessibleDescription?: string
    }
)

function OLTooltip(props: OLTooltipProps) {
  const { id, description, children, tooltipProps, overlayProps, hidden } =
    props
  const [show, setShow] = useState(false)
  const visible = show && !hidden

  useEffect(() => {
    if (hidden) {
      setShow(false)
    }
  }, [hidden])

  useEffect(() => {
    if (!visible) {
      return
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShow(false)
        e.stopPropagation()
      }
    }
    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [visible])

  const hideTooltip = (e: React.MouseEvent) => {
    if (e.detail > 0 && e.currentTarget instanceof HTMLElement) {
      e.currentTarget.blur()
    }
    setShow(false)
  }

  const delay = overlayProps?.delay
  let delayShow = DEFAULT_DELAY_SHOW
  let delayHide = DEFAULT_DELAY_HIDE
  if (delay !== undefined) {
    delayShow = typeof delay === 'number' ? delay : delay.show
    delayHide = typeof delay === 'number' ? Math.max(delay - 10, 0) : delay.hide
  }

  const label = props.type === 'label' ? props.description : undefined
  const shortcut = props.type === 'label' ? props.shortcut : undefined
  const shortcutBelowLabel =
    props.type === 'label' ? props.shortcutBelowLabel : undefined
  // A string description is kept hidden in the DOM and linked up front, so
  // it's announced on focus even before a delayed tooltip shows. A label's
  // shortcut is linked the same way, so the label isn't announced twice
  const upFrontDescription =
    props.type === 'label'
      ? shortcut && spokenShortcut(shortcut)
      : typeof props.description === 'string'
        ? props.description
        : props.accessibleDescription
  const describeUpFront = !hidden && upFrontDescription !== undefined
  // The id prop isn't reliably unique: some callers reuse one in a list
  const descriptionId = useId()
  const ariaDescribedBy = describeUpFront
    ? [children.props['aria-describedby'], descriptionId]
        .filter(Boolean)
        .join(' ')
    : children.props['aria-describedby']

  return (
    <OLTooltipContext.Provider value>
      <OverlayTrigger
        overlay={
          <UpdatingTooltip
            // Without an id, popper's ariaDescribedBy modifier leaves the
            // trigger alone
            {...tooltipProps}
            id={
              label === undefined && !describeUpFront
                ? `${id}-tooltip`
                : undefined
            }
            style={{ display: hidden ? 'none' : 'block' }}
          >
            {label !== undefined && shortcut ? (
              <OLTooltipLabelWithShortcut
                label={label}
                shortcut={shortcut}
                belowLabel={shortcutBelowLabel}
              />
            ) : (
              description
            )}
          </UpdatingTooltip>
        }
        {...overlayProps}
        delay={{ show: delayShow, hide: delayHide }}
        placement={overlayProps?.placement || 'top'}
        show={visible}
        onToggle={setShow}
      >
        {cloneElement(children, {
          ...(label !== undefined && { 'aria-label': label }),
          'aria-describedby': ariaDescribedBy,
          ...(overlayProps?.trigger !== 'click' && {
            onClick: callFnsInSequence(children.props.onClick, hideTooltip),
          }),
        })}
      </OverlayTrigger>
      {describeUpFront &&
        createPortal(
          <span id={descriptionId} hidden>
            {upFrontDescription}
          </span>,
          document.body
        )}
    </OLTooltipContext.Provider>
  )
}

export default OLTooltip
