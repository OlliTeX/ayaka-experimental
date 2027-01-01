import { useMemo } from 'react'
import { useActiveOverallTheme } from './use-active-overall-theme'
import { useUserSettingsContext } from '../context/user-settings-context'
import { isIEEEBranded } from '@/utils/is-ieee-branded'
import getMeta from '@/utils/meta'

export const useActiveEditorTheme = () => {
  const activeOverallTheme = useActiveOverallTheme()
  const {
    userSettings: {
      overallTheme,
      editorTheme,
      editorLightTheme,
      editorDarkTheme,
    },
  } = useUserSettingsContext()
  if (overallTheme !== 'system' || isIEEEBranded()) {
    return editorTheme
  } else {
    return activeOverallTheme === 'dark' ? editorDarkTheme : editorLightTheme
  }
}

export const useIsActiveEditorThemeDark = () => {
  const editorTheme = useActiveEditorTheme()
  return useMemo(() => {
    const themes = getMeta('ol-editorThemes') || []
    const legacyThemes = getMeta('ol-legacyEditorThemes') || []
    const selectedTheme =
      themes.find(theme => theme.name === editorTheme) ||
      legacyThemes.find(theme => theme.name === editorTheme)
    return selectedTheme?.dark ?? false
  }, [editorTheme])
}
