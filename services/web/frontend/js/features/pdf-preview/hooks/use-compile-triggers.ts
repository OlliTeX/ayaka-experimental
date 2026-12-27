import { useCallback, useEffect } from 'react'
import useEventListener from '../../../shared/hooks/use-event-listener'
import useDetachAction from '../../../shared/hooks/use-detach-action'

export const startCompileKeypress = (
  event: KeyboardEvent | React.KeyboardEvent<Element>
) => {
  if (event.shiftKey || event.altKey) {
    return false
  }

  if (event.ctrlKey) {
    // Ctrl+s / Ctrl+Enter / Ctrl+.
    if (event.key === 's' || event.key === 'Enter' || event.key === '.') {
      return true
    }

    // Ctrl+s with Caps-Lock on
    if (event.key === 'S' && !event.shiftKey) {
      return true
    }
  } else if (event.metaKey) {
    // Cmd+s / Cmd+Enter
    if (event.key === 's' || event.key === 'Enter') {
      return true
    }

    // Cmd+s with Caps-Lock on
    if (event.key === 'S' && !event.shiftKey) {
      return true
    }
  }
}

// Ctrl+Shift+Enter / Cmd+Shift+Enter
export const startWholeCompileKeypress = (
  event: KeyboardEvent | React.KeyboardEvent<Element>
) =>
  (event.ctrlKey || event.metaKey) &&
  event.shiftKey &&
  !event.altKey &&
  event.key === 'Enter'

export default function useCompileTriggers(
  startCompile: (options?: {
    compileTrigger?: 'button' | 'shortcut'
  }) => Promise<void>,
  setChangedAt: (...args: any[]) => void,
  networkStalled: boolean,
  // when compiles of the visible region are enabled, the keyboard shortcut
  // runs one instead of a full compile, and Ctrl/Cmd+Shift+Enter runs the
  // whole document compile; the pdf:recompile event always runs a full
  // compile
  compileVisibleRegion?: (trigger?: 'button' | 'shortcut') => Promise<void>
) {
  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (startCompileKeypress(event)) {
        event.preventDefault()
        if (!networkStalled) {
          if (compileVisibleRegion) {
            compileVisibleRegion('shortcut')
          } else {
            startCompile({ compileTrigger: 'shortcut' })
          }
        }
      } else if (compileVisibleRegion && startWholeCompileKeypress(event)) {
        event.preventDefault()
        if (!networkStalled) {
          startCompile({ compileTrigger: 'shortcut' })
        }
      }
    },
    [compileVisibleRegion, startCompile, networkStalled]
  )

  const handleStartCompile = useCallback(() => {
    startCompile({ compileTrigger: 'shortcut' })
  }, [startCompile])
  useEventListener('pdf:recompile', handleStartCompile)

  useEffect(() => {
    document.body.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.removeEventListener('keydown', handleKeyDown)
    }
  }, [handleKeyDown])

  // record doc changes when notified by the editor
  const setOrTriggerChangedAt = useDetachAction(
    'set-changed-at',
    setChangedAt,
    'detacher',
    'detached'
  )
  const setChangedAtHandler = useCallback(() => {
    setOrTriggerChangedAt(Date.now())
  }, [setOrTriggerChangedAt])
  useEventListener('doc:changed', setChangedAtHandler)
}
