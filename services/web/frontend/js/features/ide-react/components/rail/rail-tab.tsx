import OLTooltip from '@/shared/components/ol/ol-tooltip'
import MaterialIcon from '@/shared/components/material-icon'
import classNames from 'classnames'
import { ComponentProps, forwardRef, ReactElement, useId } from 'react'
import { NavLink } from 'react-bootstrap'
import { RailElement } from '@/features/ide-react/util/rail-types'

const RailTab = forwardRef<
  HTMLButtonElement,
  {
    icon: RailElement['icon']
    eventKey?: string
    open: boolean
    indicator?: ReactElement
    title: string
  } & ComponentProps<'button'>
>(({ icon, className, eventKey, open, indicator, title, ...props }, ref) => {
  const indicatorId = useId()
  const ariaDescribedBy = indicator
    ? [props['aria-describedby'], indicatorId].filter(Boolean).join(' ')
    : props['aria-describedby']

  return (
    <OLTooltip
      id={`rail-tab-tooltip-${eventKey}`}
      type="label"
      description={title}
      overlayProps={{ delay: 0, placement: 'right' }}
    >
      <NavLink
        {...props}
        aria-describedby={ariaDescribedBy}
        ref={ref}
        eventKey={eventKey}
        className={classNames('ide-rail-tab-link', className, {
          'open-rail': open,
        })}
        as="button"
      >
        <RailTabIcon icon={icon} open={open} />
        {indicator && <span id={indicatorId}>{indicator}</span>}
      </NavLink>
    </OLTooltip>
  )
})

const RailTabIcon = ({
  icon,
  open,
}: {
  icon: RailElement['icon']
  open: boolean
}) => {
  if (typeof icon === 'string') {
    return open ? (
      <MaterialIcon type={icon} className="ide-rail-tab-link-icon" />
    ) : (
      <MaterialIcon type={icon} className="ide-rail-tab-link-icon" unfilled />
    )
  } else {
    const Component = icon
    return <Component open={open} />
  }
}

RailTab.displayName = 'RailTab'

export default RailTab
