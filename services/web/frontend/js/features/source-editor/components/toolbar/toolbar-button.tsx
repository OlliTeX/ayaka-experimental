import { memo, useCallback } from 'react'
import { EditorView } from '@codemirror/view'
import { useCodeMirrorViewContext } from '../codemirror-context'
import classnames from 'classnames'
import { emitToolbarEvent } from '../../extensions/toolbar/utils/analytics'
import MaterialIcon from '@/shared/components/material-icon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'

export const ToolbarButton = memo<{
  id: string
  className?: string
  label: string
  command?: (view: EditorView) => void
  active?: boolean
  disabled?: boolean
  icon: string
  textIcon?: boolean
  hidden?: boolean
  shortcut?: string
  focusEditorAfterCommand?: boolean
}>(function ToolbarButton({
  id,
  className,
  label,
  command,
  active = false,
  disabled,
  icon,
  textIcon = false,
  hidden = false,
  shortcut,
  focusEditorAfterCommand = true,
}) {
  const view = useCodeMirrorViewContext()

  const handleMouseDown = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
  }, [])

  const handleClick = useCallback(
    (event: React.MouseEvent) => {
      emitToolbarEvent(view, id)
      if (command) {
        event.preventDefault()
        command(view)
        if (focusEditorAfterCommand) {
          view.focus()
        }
      }
    },
    [command, view, id, focusEditorAfterCommand]
  )

  const button = (
    <button
      className={classnames('ol-cm-toolbar-button', className, {
        active,
        hidden,
      })}
      onMouseDown={handleMouseDown}
      onClick={!disabled ? handleClick : undefined}
      aria-disabled={disabled}
      type="button"
    >
      {textIcon ? icon : <MaterialIcon type={icon} />}
    </button>
  )

  if (!label) {
    return button
  }

  return (
    <OLTooltip
      id={id}
      type="label"
      description={label}
      shortcut={shortcut}
      overlayProps={{ placement: 'bottom' }}
    >
      {button}
    </OLTooltip>
  )
})
