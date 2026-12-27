import { forwardRef, useContext, useId } from 'react'
import classNames from 'classnames'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from './ol-button'
import OLTooltip, { OLTooltipContext } from './ol-tooltip'
import type { IconButtonProps } from '@/shared/components/types/icon-button-props'

export type OLIconButtonProps = IconButtonProps

const OLIconButton = forwardRef<HTMLButtonElement, OLIconButtonProps>(
  (
    {
      accessibilityLabel,
      icon,
      isLoading = false,
      loadingLabel,
      size,
      className,
      unfilled,
      tooltip,
      ...props
    },
    ref
  ) => {
    const id = useId()
    const insideTooltip = useContext(OLTooltipContext)

    const iconButtonClassName = classNames(className, {
      'icon-button': !size,
      'icon-button-small': size === 'sm',
      'icon-button-large': size === 'lg',
    })
    const iconSizeClassName = size === 'lg' ? 'icon-large' : 'icon-small'
    const materialIconClassName = classNames(iconSizeClassName, {
      'button-content-hidden': isLoading,
      unfilled,
    })

    const button = (
      <OLButton
        className={iconButtonClassName}
        isLoading={isLoading}
        loadingLabel={loadingLabel}
        aria-label={accessibilityLabel}
        {...props}
        ref={ref}
      >
        <MaterialIcon className={materialIconClassName} type={icon} />
      </OLButton>
    )

    if (tooltip === false || insideTooltip) {
      return button
    }

    const tooltipContent =
      tooltip?.description === undefined
        ? ({ type: 'label', description: accessibilityLabel } as const)
        : { description: tooltip.description }

    return (
      <OLTooltip
        id={`icon-button-${id}`}
        {...tooltipContent}
        overlayProps={tooltip?.overlayProps}
        tooltipProps={tooltip?.tooltipProps}
        hidden={tooltip?.hidden}
      >
        {button}
      </OLTooltip>
    )
  }
)
OLIconButton.displayName = 'OLIconButton'

export default OLIconButton
