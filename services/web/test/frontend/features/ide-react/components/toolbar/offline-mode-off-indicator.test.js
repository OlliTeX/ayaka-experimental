const React = require('react')
const { render, screen } = require('@testing-library/react')
const { expect } = require('chai')

const fromWeb = relativePath =>
  require('node:path').join(process.cwd(), relativePath)

const indicatorPath = require.resolve(
  fromWeb(
    'frontend/js/features/ide-react/components/toolbar/offline-mode-off-indicator.tsx'
  )
)
const editorSessionContextPath = require.resolve(
  fromWeb('frontend/js/features/ide-react/context/editor-session-context.tsx')
)
const snapshotContextPath = require.resolve(
  fromWeb('frontend/js/features/ide-react/context/snapshot-context.tsx')
)
const migrationStagesPath = require.resolve(
  fromWeb('frontend/js/features/ide-react/editor/ot-migration-stages.ts')
)

describe('<OfflineModeOffIndicator />', function () {
  let originalModules
  let Indicator

  function stub(modulePath, exports) {
    originalModules.push([modulePath, require.cache[modulePath]])
    require.cache[modulePath] = {
      id: modulePath,
      filename: modulePath,
      loaded: true,
      exports: { __esModule: true, ...exports },
    }
  }

  beforeEach(function () {
    originalModules = []
    stub(editorSessionContextPath, {
      useEditorSession: () => ({ watchFailing: () => () => {} }),
      useOfflineModeIsOff: () => true,
    })
    stub(snapshotContextPath, {
      SnapshotContext: React.createContext({
        historyOtReady: false,
        abandonedWorkSent: true,
      }),
    })
    stub(migrationStagesPath, { fileTreeIsInHistory: () => false })

    originalModules.push([indicatorPath, require.cache[indicatorPath]])
    delete require.cache[indicatorPath]
    Indicator = require(indicatorPath).default
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  it('gives the warning an accessible name', function () {
    render(React.createElement(Indicator))

    const indicator = screen.getByRole('img', {
      name: 'offline_mode_is_off',
    })
    expect(indicator.getAttribute('aria-label')).to.equal(
      'offline_mode_is_off'
    )
  })
})
