import { expect } from 'chai'
import { render, renderHook } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import {
  defaultSettings,
  UserSettingsProvider,
} from '@/shared/context/user-settings-context'
import { SplitTestProvider } from '@/shared/context/split-test-context'
import { useIsActiveEditorThemeDark } from '@/shared/hooks/use-active-editor-theme'
import { EditorLoadingPane } from '@/features/ide-react/components/editor/editor-loading-pane'

const wrapper = ({ children }: PropsWithChildren) => (
  <SplitTestProvider>
    <UserSettingsProvider>{children}</UserSettingsProvider>
  </SplitTestProvider>
)

describe('useIsActiveEditorThemeDark', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-userSettings', {
      ...defaultSettings,
      overallTheme: '',
      editorTheme: 'default-theme',
      editorLightTheme: 'light-theme',
      editorDarkTheme: 'dark-theme',
    })
    window.metaAttributesCache.set('ol-editorThemes', [
      { name: 'default-theme', dark: true },
    ])
    window.metaAttributesCache.set('ol-legacyEditorThemes', [])
    window.metaAttributesCache.set('ol-brandVariation', {
      brand_id: 'not-ieee',
    })
  })

  it('reads the dark flag from the active editor theme', function () {
    const { result } = renderHook(() => useIsActiveEditorThemeDark(), {
      wrapper,
    })

    expect(result.current).to.equal(true)
  })

  it('falls back to legacy theme metadata', function () {
    window.metaAttributesCache.set('ol-editorThemes', [])
    window.metaAttributesCache.set('ol-legacyEditorThemes', [
      { name: 'default-theme', dark: true },
    ])

    const { result } = renderHook(() => useIsActiveEditorThemeDark(), {
      wrapper,
    })

    expect(result.current).to.equal(true)
  })

  it('defaults to a light loading panel when no theme matches', function () {
    window.metaAttributesCache.set('ol-editorThemes', [])
    window.metaAttributesCache.set('ol-legacyEditorThemes', [])

    const { result } = renderHook(() => useIsActiveEditorThemeDark(), {
      wrapper,
    })

    expect(result.current).to.equal(false)
  })

  it('applies the shared dark-theme state to the loading pane', function () {
    const { container } = render(<EditorLoadingPane />, { wrapper })

    expect(
      container
        .querySelector('.loading-panel')
        ?.classList.contains('loading-panel-dark')
    ).to.equal(true)
  })
})
