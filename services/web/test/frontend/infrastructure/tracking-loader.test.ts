import { expect } from 'chai'
import sinon from 'sinon'
import { createTrackingLoader } from '@/infrastructure/tracking-loader'

describe('createTrackingLoader', function () {
  afterEach(function () {
    delete (navigator as any).globalPrivacyControl
    document.cookie = 'oa=; max-age=0'
  })

  it('never loads when GPC is on, even after a consent event fires', function () {
    document.cookie = 'oa=1'
    Object.defineProperty(navigator, 'globalPrivacyControl', {
      configurable: true,
      value: true,
    })
    const cb = sinon.stub()

    createTrackingLoader(cb, 'test')
    window.dispatchEvent(new CustomEvent('cookie-consent', { detail: true }))

    expect(cb).to.not.have.been.called
  })

  it('loads once when GPC is off and consent was given', function () {
    document.cookie = 'oa=1'
    const cb = sinon.stub()

    createTrackingLoader(cb, 'test')

    expect(cb).to.have.been.calledOnce
  })
})
