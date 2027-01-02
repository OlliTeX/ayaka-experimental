import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import { EditorProviders } from '../../../helpers/editor-providers'
import {
  SettingsModalProvider,
  useSettingsModalContext,
} from '@/features/ide-settings/context/settings-modal-context'

function ModeSettingProbe() {
  const { settingsTabs } = useSettingsModalContext()
  const editorTab = settingsTabs.find(tab => tab.key === 'editor')
  const generalSection = editorTab?.sections.find(
    section => section.key === 'general'
  )
  const hasModeSetting = generalSection?.settings.some(
    setting => setting.key === 'mode'
  )

  return <output data-testid="mode-setting">{hasModeSetting ? 'present' : 'missing'}</output>
}

describe('Keybindings settings integration', function () {
  it('includes the mode setting in the Editor general section', function () {
    render(
      <EditorProviders>
        <SettingsModalProvider>
          <ModeSettingProbe />
        </SettingsModalProvider>
      </EditorProviders>
    )

    expect(screen.getByTestId('mode-setting').textContent).to.equal('present')
  })
})
