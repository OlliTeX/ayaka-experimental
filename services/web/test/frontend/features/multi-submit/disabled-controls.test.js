import { expect } from 'chai'

const MODULE_PATH = '../../../../frontend/js/features/multi-submit/index.js'
const HYDRATE_PATH = '../../../../frontend/js/features/form-helpers/hydrate-form'
const INPUT_VALIDATOR_PATH =
  '../../../../frontend/js/features/form-helpers/input-validator'

describe('multi-submit disabled controls', function () {
  let originalModules

  beforeEach(function () {
    document.body.replaceChildren()
    originalModules = new Map()
    for (const modulePath of [MODULE_PATH, HYDRATE_PATH, INPUT_VALIDATOR_PATH]) {
      const resolved = require.resolve(modulePath)
      originalModules.set(resolved, require.cache[resolved])
      delete require.cache[resolved]
    }
    const inputValidatorPath = require.resolve(INPUT_VALIDATOR_PATH)
    require.cache[inputValidatorPath] = {
      id: inputValidatorPath,
      filename: inputValidatorPath,
      loaded: true,
      exports: { __esModule: true, default: () => {} },
    }
  })

  afterEach(function () {
    for (const [resolved, original] of originalModules) {
      if (original) require.cache[resolved] = original
      else delete require.cache[resolved]
    }
    document.body.replaceChildren()
  })

  it('disables and re-enables controls through pending and idle events', function () {
    const container = document.createElement('div')
    container.setAttribute('data-ol-multi-submit', '')
    const form = document.createElement('form')
    form.setAttribute('data-ol-async-form', '')
    const button = document.createElement('button')
    button.setAttribute('data-ol-disabled-inflight', '')
    form.appendChild(button)
    container.appendChild(form)
    document.body.appendChild(container)

    require(MODULE_PATH)
    form.dispatchEvent(new Event('pending'))

    expect(button.classList.contains('disabled')).to.equal(true)
    expect(button.getAttribute('aria-disabled')).to.equal('true')
    expect(button.disabled).to.equal(false)

    form.dispatchEvent(new Event('idle'))
    expect(button.classList.contains('disabled')).to.equal(false)
    expect(button.hasAttribute('aria-disabled')).to.equal(false)
  })
})
