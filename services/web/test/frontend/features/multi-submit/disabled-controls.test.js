import { expect } from 'chai'

const MODULE_PATH = '../../../../frontend/js/features/multi-submit/index.js'

describe('multi-submit disabled controls', function () {
  let originalModule

  beforeEach(function () {
    document.body.replaceChildren()
    originalModule = require.cache[require.resolve(MODULE_PATH)]
    delete require.cache[require.resolve(MODULE_PATH)]
  })

  afterEach(function () {
    document.body.replaceChildren()
    const modulePath = require.resolve(MODULE_PATH)
    if (originalModule) {
      require.cache[modulePath] = originalModule
    } else {
      delete require.cache[modulePath]
    }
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
