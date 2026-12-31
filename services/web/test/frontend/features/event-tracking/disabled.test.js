import { expect } from 'chai'
import sinon from 'sinon'
import * as eventTracking from '@/infrastructure/event-tracking'

const MODULE_PATH =
  '../../../../frontend/js/features/event-tracking/index.js'

describe('event tracking disabled controls', function () {
  let originalModule

  beforeEach(function () {
    document.body.replaceChildren()
    originalModule = require.cache[require.resolve(MODULE_PATH)]
    delete require.cache[require.resolve(MODULE_PATH)]
  })

  afterEach(function () {
    sinon.restore()
    document.body.replaceChildren()
    const modulePath = require.resolve(MODULE_PATH)
    if (originalModule) {
      require.cache[modulePath] = originalModule
    } else {
      delete require.cache[modulePath]
    }
  })

  it('ignores aria-disabled buttons but tracks enabled buttons', function () {
    const disabledButton = document.createElement('button')
    disabledButton.setAttribute('event-tracking', 'disabled-action')
    disabledButton.setAttribute('event-tracking-trigger', 'click')
    disabledButton.setAttribute('event-tracking-mb', 'true')
    disabledButton.setAttribute('aria-disabled', 'true')

    const enabledButton = document.createElement('button')
    enabledButton.setAttribute('event-tracking', 'enabled-action')
    enabledButton.setAttribute('event-tracking-trigger', 'click')
    enabledButton.setAttribute('event-tracking-mb', 'true')

    document.body.append(disabledButton, enabledButton)
    const sendMB = sinon.spy(eventTracking, 'sendMB')

    require(MODULE_PATH)
    disabledButton.click()
    enabledButton.click()

    expect(sendMB).to.have.been.calledOnce
    expect(sendMB.firstCall.args[0]).to.equal('enabled-action')
  })
})
