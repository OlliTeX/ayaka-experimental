import { useCallback } from 'react'
import _ from 'lodash'
import { saveUserSettings } from '../utils/api'
import { UserSettings } from '../../../../../types/user-settings'
import {
  OVERALL_THEME_SYNC_EVENT,
  useUserSettingsContext,
} from '@/shared/context/user-settings-context'
import getMeta from '@/utils/meta'

// Keep the ol-userSettings meta tag in sync with the stored overall theme so
// that providers seeded later in this document (client-side navigation, lazily
// mounted drawers) initialise from the current value rather than the one the
// server rendered at page load. getMeta caches parsed values in
// window.metaAttributesCache, so the cache entry must be updated as well or
// every reader in this document keeps seeing the stale value.
function syncOverallThemeMeta(overallTheme: UserSettings['overallTheme']) {
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="ol-userSettings"]'
  )
  if (!meta) return
  try {
    const settings = JSON.parse(meta.content)
    const next = { ...settings, overallTheme }
    meta.content = JSON.stringify(next)
    window.metaAttributesCache?.set('ol-userSettings', next)
  } catch {
    // leave the meta untouched if it does not parse
  }
}

export default function useSetOverallTheme() {
  const { userSettings, setUserSettings } = useUserSettingsContext()
  const { overallTheme } = userSettings

  const setOverallTheme = useCallback(
    (overallTheme: UserSettings['overallTheme']) => {
      setUserSettings(settings => ({ ...settings, overallTheme }))
    },
    [setUserSettings]
  )

  return useCallback(
    (newOverallTheme: UserSettings['overallTheme']) => {
      if (overallTheme !== newOverallTheme) {
        const chosenTheme = _.find(
          getMeta('ol-overallThemes'),
          theme => theme.val === newOverallTheme
        )

        if (chosenTheme) {
          setOverallTheme(newOverallTheme)
          syncOverallThemeMeta(newOverallTheme)
          window.dispatchEvent(
            new CustomEvent(OVERALL_THEME_SYNC_EVENT, {
              detail: { overallTheme: newOverallTheme },
            })
          )
          saveUserSettings('overallTheme', newOverallTheme)
        }
      }
    },
    [overallTheme, setOverallTheme]
  )
}
