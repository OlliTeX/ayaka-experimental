import useEventListener from '@/shared/hooks/use-event-listener'
import { useCallback } from 'react'
import { isMac } from '@/shared/utils/os'
import { useUserSettingsContext } from '@/shared/context/user-settings-context'

const useCommandPaletteTriggers = (toggle: (initialQuery: string) => void) => {
  const {
    userSettings: { mode },
  } = useUserSettingsContext()

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      // Ctrl-P is "previous line" in Emacs
      if (mode === 'emacs' && !isMac) {
        return
      }
      const modifierKey = isMac ? event.metaKey : event.ctrlKey
      if (modifierKey && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        toggle(event.shiftKey ? '>' : '')
      }
    },
    [toggle, mode]
  )

  useEventListener('keydown', onKeyDown)
}

export default useCommandPaletteTriggers
