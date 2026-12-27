import type { ReactNode } from 'react'
import { AvailableUnfilledIcon } from '@/shared/components/material-icon'
import type { OLTooltipProps } from '@/shared/components/ol/ol-tooltip'
import { ButtonProps } from './button-props'

type BaseIconButtonProps = ButtonProps & {
  accessibilityLabel: string
  type?: 'button' | 'submit' | 'reset'
  // The label is shown as a tooltip by default. Pass a description for a
  // tooltip that says more than the label, or false for no tooltip at all.
  tooltip?:
    | false
    | ({ description?: ReactNode } & Pick<
        OLTooltipProps,
        'overlayProps' | 'tooltipProps' | 'hidden'
      >)
}

type FilledIconButtonProps = BaseIconButtonProps & {
  icon: string
  unfilled?: false
}

type UnfilledIconButtonProps = BaseIconButtonProps & {
  icon: AvailableUnfilledIcon
  unfilled: true
}

export type IconButtonProps = FilledIconButtonProps | UnfilledIconButtonProps
