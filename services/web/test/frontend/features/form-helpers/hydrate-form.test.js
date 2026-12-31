import { expect } from 'chai'

const HYDRATE_PATH = '../../../../frontend/js/features/form-helpers/hydrate-form'
const MULTI_PATH = '../../../../frontend/js/features/multi-submit'
const INPUT_VALIDATOR_PATH =
  '../../../../frontend/js/features/form-helpers/input-validator'

describe('form hydration and submit lifecycle', function () {
  let originalModules

  beforeEach(function () {
    document.body.replaceChildren()
    originalModules = new Map()
    for (const modulePath of [HYDRATE_PATH, MULTI_PATH, INPUT_VALIDATOR_PATH]) {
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

  it('enables submit buttons disabled until hydration and leaves others alone', function () {
    document.body.innerHTML = `
      <form data-ol-async-form action="/example">
        <button type="submit" disabled data-ol-disabled-until-hydrated>Send</button>
        <button type="button" disabled>Other</button>
      </form>
    `

    require(HYDRATE_PATH)

    const submit = document.querySelector('button[type="submit"]')
    const other = document.querySelector('button[type="button"]')
    expect(submit.disabled).to.equal(false)
    expect(other.disabled).to.equal(true)
  })

  it('suppresses a duplicate submit while pending and allows it after idle', function () {
    const form = document.createElement('form')
    document.body.appendChild(form)
    const { preventResubmit } = require(HYDRATE_PATH)
    let submissions = 0
    form.addEventListener('submit', event => {
      event.preventDefault()
      submissions++
    })
    preventResubmit(form)

    form.dispatchEvent(new Event('pending'))
    const blocked = new Event('submit', { cancelable: true })
    form.dispatchEvent(blocked)
    expect(blocked.defaultPrevented).to.equal(true)
    expect(submissions).to.equal(0)

    form.dispatchEvent(new Event('idle'))
    form.dispatchEvent(new Event('submit', { cancelable: true }))
    expect(submissions).to.equal(1)
  })

  it('enables the button before an auto-submit click', async function () {
    document.body.innerHTML = `
      <form>
        <button type="submit" disabled data-ol-disabled-until-hydrated>Send</button>
      </form>
    `
    const form = document.querySelector('form')
    const button = form.querySelector('button')
    form.setAttribute('data-ol-auto-submit', '')
    const { hydrateAsyncForm } = require(HYDRATE_PATH)
    const disabledWhenClicked = []
    button.addEventListener('click', event => {
      event.preventDefault()
      disabledWhenClicked.push(button.disabled)
    })

    hydrateAsyncForm(form)
    await new Promise(resolve => setTimeout(resolve, 10))

    expect(disabledWhenClicked).to.deep.equal([false])
  })

  it('restores the idle state when a form is restored from bfcache', function () {
    const form = document.createElement('form')
    document.body.appendChild(form)
    const { hydrateAsyncForm } = require(HYDRATE_PATH)
    let idleEvents = 0
    form.addEventListener('idle', () => idleEvents++)
    hydrateAsyncForm(form)
    form.dispatchEvent(new Event('pending'))

    const pageshow = new Event('pageshow')
    Object.defineProperty(pageshow, 'persisted', { value: true })
    window.dispatchEvent(pageshow)

    expect(idleEvents).to.equal(1)
  })

  it('suppresses a sibling submit while a multi-submit source is pending', function () {
    document.body.innerHTML = `
      <div data-ol-multi-submit>
        <form data-ol-async-form action="/one"><button>One</button></form>
        <form data-ol-async-form action="/two"><button>Two</button></form>
      </div>
    `
    require(MULTI_PATH)
    const forms = document.querySelectorAll('form')
    let siblingSubmissions = 0
    forms[1].addEventListener('submit', event => {
      event.preventDefault()
      siblingSubmissions++
    })

    forms[0].dispatchEvent(new Event('pending'))
    forms[1].dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))

    expect(siblingSubmissions).to.equal(0)
  })
})
