import { expect } from 'chai'
import HTTPStatus from 'http-status'
import fetch from 'node-fetch'
import { ObjectId } from 'mongodb'

import cleanup from '../storage/support/cleanup.js'
import * as testServer from './support/test_server.js'
import {
  cacheOwnerHasDropbox,
  getCachedOwnerHasDropbox,
} from '../../../../storage/lib/chunk_store/redis.ts'

async function clearCache(projectIds, authorization) {
  return await fetch(
    testServer.url('/api/projects/clear-owner-has-dropbox-cache'),
    {
      method: 'POST',
      body: JSON.stringify({ projectIds }),
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
      },
    }
  )
}

describe('clearing the owner Dropbox cache', function () {
  beforeEach(cleanup.everything)

  it('clears the cached answer for each project', async function () {
    const projectIds = [new ObjectId().toString(), new ObjectId().toString()]
    for (const projectId of projectIds) {
      await cacheOwnerHasDropbox(projectId, false)
    }

    const response = await clearCache(projectIds, testServer.basicAuthHeader)

    expect(response.status).to.equal(HTTPStatus.NO_CONTENT)
    for (const projectId of projectIds) {
      expect(await getCachedOwnerHasDropbox(projectId)).to.be.null
    }
  })

  it('requires basic auth', async function () {
    const projectId = new ObjectId().toString()
    await cacheOwnerHasDropbox(projectId, false)

    const response = await clearCache([projectId], 'Basic bm9wZTpub3Bl')

    expect(response.status).to.equal(HTTPStatus.UNAUTHORIZED)
    expect(await getCachedOwnerHasDropbox(projectId)).to.equal(false)
  })
})
