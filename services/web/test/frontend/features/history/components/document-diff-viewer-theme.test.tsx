import { expect } from 'chai'
import { render, waitFor } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'
import { EditorProviders } from '../../../helpers/editor-providers'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/history/components/diff-view/document-diff-viewer.tsx'
  )
)
const themePath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/history/extensions/theme.ts')
)
const themeHookPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/hooks/use-active-editor-theme.tsx')
)

describe('DocumentDiffViewer dark theme options', function () {
  let originalModules: Array<[string, any]>
  let themeSpy: sinon.SinonStub
  let setOptionsThemeSpy: sinon.SinonStub
  let DocumentDiffViewer: any

  function stub(modulePath: string, exports: Record<string, unknown>) {
    originalModules.push([modulePath, require.cache[modulePath]])
    require.cache[modulePath] = {
      id: modulePath,
      filename: modulePath,
      loaded: true,
      exports: { __esModule: true, ...exports },
    } as any
  }

  beforeEach(async function () {
    originalModules = []
    themeSpy = sinon.stub().returns([])
    setOptionsThemeSpy = sinon.stub().returns({ effects: [] })

    stub(themePath, {
      theme: themeSpy,
      setOptionsTheme: setOptionsThemeSpy,
    })
    stub(themeHookPath, { useIsActiveEditorThemeDark: () => true })

    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: DocumentDiffViewer } = await import(
      '@/features/history/components/diff-view/document-diff-viewer'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    sinon.restore()
  })

  it('passes dark mode to initial and updated themes', async function () {
    render(
      <EditorProviders>
        <DocumentDiffViewer doc="test" highlights={[]} />
      </EditorProviders>
    )

    await waitFor(() => expect(setOptionsThemeSpy).to.have.been.called)
    expect(themeSpy.firstCall.args[0]).to.include({ dark: true })
    expect(setOptionsThemeSpy.firstCall.args[0]).to.include({ dark: true })
  })
})
