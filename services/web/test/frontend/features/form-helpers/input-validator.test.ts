import { expect } from 'chai'
import sinon from 'sinon'
import Module from 'node:module'

let inputValidator: (input: HTMLInputElement | HTMLTextAreaElement) => void
const originalResolveFilename = (Module as any)._resolveFilename

function pointerEvent(type: string) {
  return new Event(type, { bubbles: true })
}

describe('inputValidator pointer handling', function () {
  let input: HTMLInputElement
  let link: HTMLAnchorElement
  let message: HTMLElement
  let registerClick: sinon.SinonStub

  beforeEach(async function () {
    ;(Module as any)._resolveFilename = function (request, ...args) {
      if (request === '@phosphor-icons/webcomponents/PhWarningCircle') {
        return '/tmp/ayakaleaf-ph-warning-circle-stub.cjs'
      }
      return originalResolveFilename.call(this, request, ...args)
    }
    try {
      ;({ default: inputValidator } = await import(
        '@/features/form-helpers/input-validator'
      ))
    } finally {
      ;(Module as any)._resolveFilename = originalResolveFilename
    }

    // Reset the module-level pointer state between tests.
    document.dispatchEvent(pointerEvent('pointerup'))
    document.dispatchEvent(pointerEvent('pointercancel'))

    document.body.innerHTML = `
      <form>
        <div class="form-group">
          <label for="email">Email</label>
          <input id="email" name="email" type="email" required>
        </div>
        <button type="submit">Log in</button>
        <p>Don't have an account? <a href="#register">Register</a></p>
      </form>
    `
    input = document.querySelector('#email') as HTMLInputElement
    link = document.querySelector('a') as HTMLAnchorElement
    registerClick = sinon.stub()
    link.addEventListener('click', event => {
      event.preventDefault()
      registerClick()
    })
    inputValidator(input)
    message = input.nextElementSibling as HTMLElement
  })

  afterEach(function () {
    document.dispatchEvent(pointerEvent('pointerup'))
    document.dispatchEvent(pointerEvent('pointercancel'))
    document.body.replaceChildren()
    sinon.restore()
  })

  it('shows a validation message after the input is left', function () {
    input.value = 'foo'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur'))

    expect(message.hidden).to.equal(false)
    expect(message.textContent?.trim()).to.not.equal('')
  })

  it('defers validation until pointer release without swallowing the link click', function () {
    input.value = 'foo'
    input.dispatchEvent(new Event('input', { bubbles: true }))

    link.dispatchEvent(pointerEvent('pointerdown'))
    input.dispatchEvent(new Event('blur'))

    expect(message.hidden).to.equal(true)

    link.dispatchEvent(pointerEvent('pointerup'))
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))

    expect(registerClick).to.have.been.calledOnce
    expect(message.hidden).to.equal(false)
    expect(message.textContent?.trim()).to.not.equal('')
  })
})
