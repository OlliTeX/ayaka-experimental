import { screen, render } from '@testing-library/react'
import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import { SettingsModalProvider } from '@/features/ide-settings/context/settings-modal-context'
import {
  EditorProviders,
  projectDefaults,
} from '../../../helpers/editor-providers'
import userEvent from '@testing-library/user-event'
import DraftSetting from '@/features/ide-settings/components/compiler-settings/draft-setting'

describe('<DraftSetting />', function () {
  afterEach(function () {
    window.metaAttributesCache.delete('ol-splitTestVariants')
    window.metaAttributesCache.delete('ol-canUsePng2Pdf')
    window.metaAttributesCache.delete('ol-canUseOptimizedCompiles')
    localStorage.clear()
    fetchMock.removeRoutes().clearHistory()
  })

  function renderSetting() {
    render(
      <EditorProviders>
        <SettingsModalProvider>
          <DraftSetting />
        </SettingsModalProvider>
      </EditorProviders>
    )

    return screen.getByLabelText(
      'Skip images (draft mode)'
    ) as HTMLInputElement
  }

  it('is off by default and can be toggled on and back off', async function () {
    const toggle = renderSetting()

    expect(toggle.checked).to.be.false
    expect(localStorage.getItem(`draft:${projectDefaults._id}`)).to.be.null

    await userEvent.click(toggle)

    expect(toggle.checked).to.be.true
    expect(localStorage.getItem(`draft:${projectDefaults._id}`)).to.equal(
      'true'
    )

    await userEvent.click(toggle)

    expect(toggle.checked).to.be.false
    expect(!!localStorage.getItem(`draft:${projectDefaults._id}`)).to.be.false
  })

  it('does not persist a project setting when switching to draft mode', async function () {
    // Draft is a local-only setting; toggling it must not touch the shared
    // project-wide Optimise images preference in this fork.
    window.metaAttributesCache.set('ol-canUsePng2Pdf', true)
    const toggle = renderSetting()

    const saveSettingsMock = fetchMock.post(
      `express:/project/:projectId/settings`,
      { status: 200 },
      { delay: 0 }
    )

    await userEvent.click(toggle)

    expect(toggle.checked).to.be.true
    expect(localStorage.getItem(`draft:${projectDefaults._id}`)).to.equal(
      'true'
    )
    expect(
      saveSettingsMock.callHistory.called(
        `/project/${projectDefaults._id}/settings`
      )
    ).to.be.false
  })
})
