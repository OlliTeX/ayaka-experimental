import {
  createContext,
  useContext,
  useMemo,
  Dispatch,
  SetStateAction,
  FC,
  useState,
  useEffect,
} from 'react'
import { UserSettings } from '../../../../types/user-settings'
import getMeta from '@/utils/meta'

export const defaultSettings: UserSettings = {
  pdfViewer: 'pdfjs',
  autoComplete: true,
  autoPairDelimiters: true,
  syntaxValidation: false,
  previewTabs: false,
  editorTheme: 'textmate',
  editorDarkTheme: 'overleaf_dark',
  editorLightTheme: 'textmate',
  overallTheme: '',
  mode: 'default',
  fontSize: 12,
  fontFamily: 'monaco',
  lineHeight: 'normal',
  mathPreview: true,
  editorTabs: true,
  referencesSearchMode: 'advanced',
  breadcrumbs: false,
  nonBlinkingCursor: false,
  darkModePdf: false,
  floatingMenu: true,
  highlight: [
    { tag: 'TODO', color: '#ff8c00' },
    { tag: 'FIXME', color: '#e5484d' },
    { tag: 'BUG', color: '#8b5cf6' },
    { tag: 'CITATION', color: '#3b82f6' },
  ],
  zotero: {
    enabled: true,
    groups: [],
    disablePersonalLibrary: false,
  },
  mendeley: {
    enabled: true,
    groups: [],
    disablePersonalLibrary: false,
  },
  papers: {
    enabled: true,
    groups: [],
    disablePersonalLibrary: false,
  },
}

type UserSettingsContextValue = {
  userSettings: UserSettings
  setUserSettings: Dispatch<
    SetStateAction<UserSettingsContextValue['userSettings']>
  >
}

export const UserSettingsContext = createContext<
  UserSettingsContextValue | undefined
>(undefined)

// Every UserSettingsProvider seeds its state from the ol-userSettings meta tag
// exactly once (at mount). Pages that mount more than one provider — e.g. the
// project-list page mounts the drawer's own provider inside DsNavDrawer on top
// of the page-level one — can therefore diverge: changing the overall theme via
// one instance leaves the others showing a stale selection. useSetOverallTheme
// broadcasts this event so every mounted instance converges on the new value.
export const OVERALL_THEME_SYNC_EVENT = 'ol-user-settings-overall-theme'

export const UserSettingsProvider: FC<React.PropsWithChildren> = ({
  children,
}) => {
  const [userSettings, setUserSettings] = useState<UserSettings>(
    () => getMeta('ol-userSettings') || defaultSettings
  )

  useEffect(() => {
    const listener = (event: Event) => {
      const { overallTheme } = (
        event as CustomEvent<{ overallTheme: UserSettings['overallTheme'] }>
      ).detail
      setUserSettings(prev => ({ ...prev, overallTheme }))
    }
    window.addEventListener(OVERALL_THEME_SYNC_EVENT, listener)
    return () => window.removeEventListener(OVERALL_THEME_SYNC_EVENT, listener)
  }, [])

  const value = useMemo<UserSettingsContextValue>(
    () => ({
      userSettings,
      setUserSettings,
    }),
    [userSettings, setUserSettings]
  )

  return (
    <UserSettingsContext.Provider value={value}>
      {children}
    </UserSettingsContext.Provider>
  )
}

export function useUserSettingsContext() {
  const context = useContext(UserSettingsContext)
  if (!context) {
    throw new Error(
      'useUserSettingsContext is only available inside UserSettingsProvider'
    )
  }
  return context
}
