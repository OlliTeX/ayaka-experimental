import { expect } from 'chai'
import sinon from 'sinon'
import { upgradePlan } from '@/main/account-upgrade'

describe('upgradePlan', function () {
  afterEach(function () {
    sinon.restore()
  })

  it('includes the paywall type in the plan URL', function () {
    const openedWindow = { location: '' }
    sinon.stub(window, 'open').returns(openedWindow as any)

    upgradePlan('offline-mode', { paywallType: 'offline-mode' })

    expect(openedWindow.location).to.contain('paywall-type=offline-mode')
    expect(openedWindow.location).to.contain('itm_campaign=offline-mode')
  })
})
