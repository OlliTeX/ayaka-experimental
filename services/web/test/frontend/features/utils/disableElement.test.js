import { expect } from 'chai'
import {
  disableElement,
  enableElement,
} from '@/features/utils/disableElement'

describe('disableElement', function () {
  it('keeps buttons and links focusable while marking them disabled', function () {
    const button = document.createElement('button')
    const link = document.createElement('a')

    disableElement(button)
    disableElement(link)

    for (const element of [button, link]) {
      expect(Boolean(element.disabled)).to.equal(false)
      expect(element.classList.contains('disabled')).to.equal(true)
      expect(element.getAttribute('aria-disabled')).to.equal('true')
    }

    enableElement(button)
    enableElement(link)

    for (const element of [button, link]) {
      expect(Boolean(element.disabled)).to.equal(false)
      expect(element.classList.contains('disabled')).to.equal(false)
      expect(element.hasAttribute('aria-disabled')).to.equal(false)
    }
  })

  it('disables and re-enables other form controls normally', function () {
    const input = document.createElement('input')

    disableElement(input)
    expect(input.disabled).to.equal(true)
    expect(input.getAttribute('aria-disabled')).to.equal('true')

    enableElement(input)
    expect(input.disabled).to.equal(false)
    expect(input.hasAttribute('aria-disabled')).to.equal(false)
  })
})
