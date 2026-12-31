const Module = require('node:module')

// Node's own loader, which strips the types of a .ts file itself
const loadWithNode = Module._extensions['.js']

// Run babel on tests to allow support for import/export statements in Node
require('@babel/register')({
  extensions: ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts'],
  plugins: [
    [
      'module-resolver',
      {
        alias: {
          '^@/(.+)': './frontend/js/\\1',
          '^@shared/(.+)': './shared/\\1',
          '^@modules/(.+)': './modules/\\1',
          '^@ol-types/(.+)': './types/\\1',
        },
      },
    ],
  ],
})

// editor-core's .ts goes to Node's loader, not @babel/register. A .ts file
// that register skips (one required mid-compile) would reach Node without its
// format and load as JavaScript.
const loadWithRegister = Module._extensions['.ts']
Module._extensions['.ts'] = (module, filename) =>
  /[\\/]libraries[\\/](?:overleaf-)?editor-core[\\/]/.test(filename)
    ? loadWithNode(module, filename)
    : loadWithRegister(module, filename)

// Load JSDOM to mock the DOM in Node
// Set pretendToBeVisual to enable requestAnimationFrame
require('jsdom-global')(undefined, {
  pretendToBeVisual: true,
  url: 'https://www.test-overleaf.com/',
})

// JSDOM doesn't define devicePixelRatio, which some frontend code reads as a
// bare global
if (typeof global.devicePixelRatio === 'undefined') {
  global.devicePixelRatio = 1
  window.devicePixelRatio = 1
}

// jsdom's getComputedStyle matches every rule of every stylesheet in the
// document against the element on each call (and against its ancestors, for
// inherited properties), and Testing Library's *ByRole queries and
// accessible-name computation call it for every candidate element. The suite
// imports CSS as empty modules, so the only stylesheets that ever appear are
// ones injected at runtime (e.g. by CodeMirror's style-mod), which stay in the
// shared document for the rest of the run and made every later test slower.
// Hide them from getComputedStyle so its cost doesn't depend on which tests
// ran earlier. Inline styles and jsdom's default stylesheet still apply.
const { implForWrapper } = require('jsdom/lib/jsdom/living/generated/utils')
const styleSheetList = implForWrapper(document.styleSheets)
const jsdomGetComputedStyle = window.getComputedStyle
globalThis.getComputedStyle =
  global.getComputedStyle =
  window.getComputedStyle =
    function getComputedStyle(...args) {
      const sheets = styleSheetList._list
      styleSheetList._list = []
      try {
        return jsdomGetComputedStyle.apply(this, args)
      } finally {
        styleSheetList._list = sheets
      }
    }

const path = require('path')
process.env.OVERLEAF_CONFIG = path.resolve(
  __dirname,
  '../../config/settings.webpack.js'
)

// Hand the editor offline mode, as a page entry does. After the config above, which is
// where the macro reads the module's path from; without this every test would see the
// seam's fallbacks whether or not the module is built.
require('@/infrastructure/offline-mode-module')

// Load sinon-chai assertions so expect(stubFn).to.have.been.calledWith('abc')
// has a nicer failure messages
const chai = require('chai')
chai.use(require('sinon-chai'))
const chaiAsPromised = require('chai-as-promised')
chai.use(chaiAsPromised.default ?? chaiAsPromised)

// Populate meta for top-level access in modules on import
const { resetMeta } = require('./helpers/reset-meta')
resetMeta()
// i18n requires access to 'ol-i18n' as defined above
require('../../frontend/js/i18n')

const moment = require('moment')
moment.updateLocale('en', {
  calendar: {
    lastDay: '[Yesterday]',
    sameDay: '[Today]',
    nextDay: '[Tomorrow]',
    lastWeek: 'ddd, Do MMM YY',
    nextWeek: 'ddd, Do MMM YY',
    sameElse: 'ddd, Do MMM YY',
  },
})

// workaround for missing keys in jsdom-global's keys.js
globalThis.AbortController = global.AbortController = window.AbortController
globalThis.MutationObserver = global.MutationObserver = window.MutationObserver
globalThis.StorageEvent = global.StorageEvent = window.StorageEvent
globalThis.SVGElement = global.SVGElement = window.SVGElement
globalThis.localStorage = global.localStorage = window.localStorage
globalThis.cancelAnimationFrame = global.cancelAnimationFrame =
  window.cancelAnimationFrame
globalThis.requestAnimationFrame = global.requestAnimationFrame =
  window.requestAnimationFrame
globalThis.sessionStorage = global.sessionStorage = window.sessionStorage

// add a no-op stub for ResizeObserver. jsdom has no layout, so the
// @juggle/resize-observer polyfill never reported a real size, but its
// scheduler called getComputedStyle on every observed element on every DOM
// mutation and animation frame, which dominated the run time of the suite.
// Tests that need a resize callback can install their own stub.
globalThis.ResizeObserver =
  global.ResizeObserver =
  window.ResizeObserver =
    class ResizeObserver {
      observe(target, options) {}
      unobserve(target) {}
      disconnect() {}
    }

// add a no-op stub for IntersectionObserver, which jsdom does not implement.
// Tests that need an intersection callback can install their own stub.
globalThis.IntersectionObserver =
  global.IntersectionObserver =
  window.IntersectionObserver =
    class IntersectionObserver {
      root = null
      rootMargin = ''
      thresholds = []
      constructor(callback, options) {}
      observe(target) {}
      unobserve(target) {}
      disconnect() {}
      takeRecords() {
        return []
      }
    }

// add stub for matchMedia (used by react-bootstrap's Offcanvas, among others)
globalThis.matchMedia =
  global.matchMedia =
  window.matchMedia =
    query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {
        return false
      },
    })

// add stub for BroadcastChannel (unused in these tests)
globalThis.BroadcastChannel =
  global.BroadcastChannel =
  window.BroadcastChannel =
    class BroadcastChannel {
      // Unused arguments left to document the signature of the stubbed function.
      addEventListener(type, listener) {}
      removeEventListener(type, listener) {}
      postMessage(message) {}
      close() {}
    }

// add stub for WebSocket state enum
globalThis.WebSocket = class WebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
}

// node-fetch doesn't accept relative URL's: https://github.com/node-fetch/node-fetch/blob/master/docs/v2-LIMITS.md#known-differences
const fetch = require('node-fetch')
globalThis.fetch =
  global.fetch =
  window.fetch =
    (url, ...options) => fetch(new URL(url, 'http://127.0.0.1'), ...options)

// ignore style/image files
const { addHook } = require('pirates')
addHook(() => '', {
  exts: ['.css', '.scss', '.svg', '.png', '.gif', '.mp4', '.ort', '.webp'],
  ignoreNodeModules: false,
})

globalThis.HTMLElement.prototype.scrollIntoView = () => {}

globalThis.DOMParser = window.DOMParser

// Polyfill for IndexedDB
require('fake-indexeddb/auto')

const fetchMock = require('fetch-mock').default

fetchMock.spyGlobal()
fetchMock.config.fetch = global.fetch
fetchMock.config.Response = fetch.Response

Object.defineProperty(navigator, 'onLine', {
  configurable: true,
  get: () => true,
})

// Reset the shared jsdom window after each test, as the whole run shares one window.
const { cleanup } = require('@testing-library/react')

exports.mochaHooks = {
  beforeAll() {
    window.localStorage.clear()
    window.sessionStorage.clear()
  },

  // Reset meta here rather than in afterEach: root afterEach hooks run after
  // the nested ones, so a test tearing meta down would do it under a tree
  // that is still mounted.
  beforeEach() {
    resetMeta()
  },

  afterEach() {
    window.history.replaceState(null, '', '/')

    // Root hooks run before Testing Library's own afterEach, so unmount here:
    // emptying the body underneath a mounted tree would skip React's effect
    // cleanups. cleanup() is idempotent, so the later hook becomes a no-op.
    cleanup()

    document.body.replaceChildren()
    for (const { name } of [...document.body.attributes]) {
      document.body.removeAttribute(name)
    }

    // Read the storage off the window rather than the global: the
    // local-storage tests replace `global.localStorage` with a stub and leave
    // it undefined, while the jsdom window keeps the real one throughout.
    // This resets the store itself, so it bypasses the customLocalStorage wrapper.
    window.localStorage.clear()
    window.sessionStorage.clear()
  },
}
