const { expect } = require('chai')
const { fetchNothing } = require('@overleaf/fetch-utils')
const DocUpdaterApp = require('./helpers/DocUpdaterApp')

describe('Health Check', function () {
  before(async function () {
    await DocUpdaterApp.ensureRunning()
  })

  it('should respond to the liveness check', async function () {
    const response = await fetchNothing('http://127.0.0.1:3003/health_check')
    expect(response.status).to.equal(200)
  })

  it('should respond to the readiness check', async function () {
    const response = await fetchNothing('http://127.0.0.1:3003/status')
    expect(response.status).to.equal(200)
  })
})
