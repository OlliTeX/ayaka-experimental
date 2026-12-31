import React, { forwardRef } from 'react'
import { Form, FormControlProps as FormControlProps } from 'react-bootstrap'
import classnames from 'classnames'
import OLSpinner from './ol-spinner'

// A character count needs a limit to count against.
type CharacterCountProps =
  | { showCharacterCount: true; maxLength: number | string }
  | { showCharacterCount?: false; maxLength?: number | string }

export type OLFormControlProps = Omit<FormControlProps, 'maxLength'> & {
  prepend?: React.ReactNode
  append?: React.ReactNode
  rows?: number
  'data-ol-dirty'?: unknown
  'main-field'?: any // For the CM6's benefit in the editor search panel
  loading?: boolean
} & CharacterCountProps

function CharacterCount({ count, max }: { count: number; max: number }) {
  return (
    <span className="form-control-counter" aria-hidden="true">
      {count}/{max}
    </span>
  )
}

const OLFormControl = forwardRef<HTMLInputElement, OLFormControlProps>(
  (props, ref) => {
    const {
      prepend,
      append,
      loading,
      className,
      showCharacterCount,
      maxLength,
      ...rest
    } = props

    // The fork uses numeric strings for maxLength in several callers. Keep
    // those callers compatible while the counter and DOM input use numbers.
    const normalizedMaxLength = maxLength == null ? undefined : Number(maxLength)

    const characterCount = showCharacterCount ? (
      <CharacterCount
        count={String(props.value ?? '').length}
        max={normalizedMaxLength!}
      />
    ) : null

    // The widest the counter gets is "max/max"; the stylesheet reserves that
    // much room at the end of the input.
    const counterWidth = showCharacterCount
      ? `${String(maxLength).length * 2 + 1}ch`
      : undefined

    const resolvedAppend = loading ? (
      <OLSpinner size="sm" />
    ) : characterCount ? (
      <>
        {append}
        {characterCount}
      </>
    ) : (
      append
    )

    if (prepend || resolvedAppend) {
      const wrapperClassNames = classnames('form-control-wrapper', {
        'form-control-wrapper-sm': props.size === 'sm',
        'form-control-wrapper-lg': props.size === 'lg',
        'form-control-wrapper-disabled': props.disabled,
      })

      const formControlClassNames = classnames(className, {
        'form-control-offset-start': prepend,
        'form-control-offset-end': resolvedAppend,
      })

      return (
        <div
          className={wrapperClassNames}
          style={
            counterWidth
              ? ({
                  '--form-control-counter-width': counterWidth,
                } as React.CSSProperties)
              : undefined
          }
        >
          {prepend && (
            <span className="form-control-start-icon">{prepend}</span>
          )}
          <Form.Control
            {...rest}
            maxLength={normalizedMaxLength}
            className={formControlClassNames}
            ref={ref}
          />
          {resolvedAppend && (
            <span className="form-control-end-icon">{resolvedAppend}</span>
          )}
        </div>
      )
    }

    return (
      <Form.Control
        ref={ref}
        className={className}
        maxLength={normalizedMaxLength}
        {...rest}
      />
    )
  }
)
OLFormControl.displayName = 'OLFormControl'

export default OLFormControl
