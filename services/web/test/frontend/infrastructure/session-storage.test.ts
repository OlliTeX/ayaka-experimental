import { expect } from 'chai'
import sinon from 'sinon'
import sessionStorage from '@/infrastructure/session-storage'

describe('sessionStorage prefix inspection', function () {
  beforeEach(function () {
    window.sessionStorage.clear()
  })

  afterEach(function () {
    sinon.restore()
    window.sessionStorage.clear()
  })

  it('finds matching keys and reports when none match', function () {
    window.sessionStorage.setItem('project:user', 'value')
    window.sessionStorage.setItem('other:key', 'value')

    expect(sessionStorage.hasAnyWithPrefix('project:')).to.equal(true)
    expect(sessionStorage.hasAnyWithPrefix('missing:')).to.equal(false)
  })

  it('fails closed when session storage cannot be inspected', function () {
    sinon.stub(window.sessionStorage, 'key').throws(new Error('denied'))

    expect(sessionStorage.hasAnyWithPrefix('project:')).to.equal(false)
  })
})
