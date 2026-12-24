import { expect } from 'chai'
import nodeFetch from 'node-fetch'
import * as testServer from './support/test_server.js'

describe('/smoke_test', function () {
  it('renders 200 when Mongo is reachable', async function () {
    const response = await nodeFetch(testServer.url('/smoke_test'))
    expect(response.status).to.equal(200)
  })
})
