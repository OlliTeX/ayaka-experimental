const path = require('node:path')
const Module = require('node:module')
const { expect } = require('chai')

const fromWeb = relativePath => path.join(process.cwd(), relativePath)

const pagePath = require.resolve(fromWeb('frontend/js/pages/ide.tsx'))
const offlineModulePath = require.resolve(
  fromWeb('frontend/js/infrastructure/offline-mode-module.ts')
)
const rootPath = require.resolve(
  fromWeb('frontend/js/features/ide-react/components/ide-root.tsx')
)
const sideEffectPaths = [
  'frontend/js/utils/webpack-public-path.ts',
  'frontend/js/infrastructure/error-reporter.ts',
  'frontend/js/infrastructure/hotjar.ts',
  'frontend/js/infrastructure/mixpanel-autocapture.ts',
].map(fromWeb).map(modulePath => require.resolve(modulePath))

describe('IDE page offline-mode entry', function () {
  let originalModules

  function stub(modulePath, exports = {}) {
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
    stub(rootPath, { default: () => null })
    stub(offlineModulePath)
    for (const modulePath of sideEffectPaths) stub(modulePath)

    originalModules.push([pagePath, require.cache[pagePath]])
    delete require.cache[pagePath]
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  it('loads offline-mode registration without removing the fork analytics', function () {
    const requests = []
    const originalLoad = Module._load
    Module._load = function (request, parent, isMain) {
      if (parent?.filename === pagePath) requests.push(request)
      return originalLoad.call(this, request, parent, isMain)
    }

    try {
      require(pagePath)
    } finally {
      Module._load = originalLoad
    }

    expect(requests).to.include('../infrastructure/offline-mode-module')
    expect(requests).to.include('../infrastructure/hotjar')
  })
})
