import { expect } from 'chai'
import { isGpcEnabled } from '@/features/cookie-banner/utils'

describe('isGpcEnabled', function () {
  afterEach(function () {
    delete (navigator as any).globalPrivacyControl
  })

  it('is true when the browser sets globalPrivacyControl to true', function () {
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      value: true,
    })

    expect(isGpcEnabled()).to.be.true
  })

  it('is false when the browser sets globalPrivacyControl to false', function () {
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      value: false,
    })

    expect(isGpcEnabled()).to.be.false
  })

  it('is false when the browser does not set globalPrivacyControl', function () {
    expect(isGpcEnabled()).to.be.false
  })
})
