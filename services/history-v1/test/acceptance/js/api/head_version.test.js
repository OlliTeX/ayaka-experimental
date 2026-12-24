import { expect } from 'chai'
import HTTPStatus from 'http-status'
import { ObjectId } from 'mongodb'
import cleanup from '../storage/support/cleanup.js'
import * as fixtures from '../storage/support/fixtures.js'
import { expectHttpError } from './support/expect_response.js'
import * as testProjects from './support/test_projects.js'
import * as testServer from './support/test_server.js'
import { BlobStore, persistChanges } from '../../../../storage/index.ts'
import queueChanges from '../../../../storage/lib/queue_changes.ts'
import { getState } from '../../../../storage/lib/chunk_store/redis.ts'
import { Change, File, Operation } from '@overleaf/editor-core'

describe('head version', function () {
  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  // Persist every change instead of leaving some in the redis buffer
  function farFutureLimits() {
    const farFuture = new Date()
    farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
    return {
      minChangeTimestamp: farFuture,
      maxChangeTimestamp: farFuture,
    }
  }

  function getHeadVersion(projectId) {
    return testServer.basicAuthClient.apis.Project.getHeadVersion({
      project_id: projectId,
    })
  }

  it('returns the end version of the persisted history', async function () {
    const projectId = await testProjects.createEmptyProject()
    await persistChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('a.tex', File.fromString('a'))],
          new Date('2025-01-01T12:00:00.000Z'),
          []
        ),
        new Change(
          [Operation.addFile('b.tex', File.fromString('b'))],
          new Date('2025-01-02T12:00:00.000Z'),
          []
        ),
      ],
      farFutureLimits(),
      0
    )

    const response = await getHeadVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({ version: 2 })
  })

  it('includes changes that are only in the redis buffer', async function () {
    const projectId = await testProjects.createEmptyProject()
    const blobStore = new BlobStore(projectId)
    const blob = await blobStore.putString('hello')
    await persistChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('a.tex', File.createLazyFromBlobs(blob))],
          new Date('2025-01-01T12:00:00.000Z'),
          []
        ),
      ],
      farFutureLimits(),
      0
    )
    await queueChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('b.tex', File.createLazyFromBlobs(blob))],
          new Date('2025-01-02T12:00:00.000Z'),
          []
        ),
      ],
      1
    )
    const state = await getState(projectId)
    expect(state.persistedVersion).to.be.null
    expect(state.headVersion).to.equal(2)

    const response = await getHeadVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({ version: 2 })
  })

  it('returns version zero for a project with no changes', async function () {
    const projectId = await testProjects.createEmptyProject()
    const response = await getHeadVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({ version: 0 })
  })

  it('returns 404 for an unknown project', async function () {
    await expectHttpError(
      getHeadVersion(new ObjectId().toString()),
      HTTPStatus.NOT_FOUND
    )
  })

  describe('authentication', function () {
    let projectId

    beforeEach(async function () {
      projectId = await testProjects.createEmptyProject()
    })

    it('rejects unauthenticated requests', async function () {
      await expectHttpError(
        testServer.client.apis.Project.getHeadVersion({
          project_id: projectId,
        }),
        HTTPStatus.UNAUTHORIZED
      )
    })

    it('accepts a JWT for the project', async function () {
      const client = await testServer.createClientForProject(projectId)
      const response = await client.apis.Project.getHeadVersion({
        project_id: projectId,
      })
      expect(response.status).to.equal(HTTPStatus.OK)
    })

    it('rejects a JWT for another project', async function () {
      const otherProjectId = await testProjects.createEmptyProject()
      const client = await testServer.createClientForProject(otherProjectId)
      await expectHttpError(
        client.apis.Project.getHeadVersion({ project_id: projectId }),
        HTTPStatus.FORBIDDEN
      )
    })
  })
})
