import { expect } from 'chai'
import HTTPStatus from 'http-status'
import { ObjectId } from 'mongodb'

import cleanup from '../storage/support/cleanup.js'
import * as fixtures from '../storage/support/fixtures.js'
import { expectHttpError } from './support/expect_response.js'
import * as testProjects from './support/test_projects.js'
import * as testServer from './support/test_server.js'

import {
  BlobStore,
  chunkStore,
  persistChanges,
} from '../../../../storage/index.ts'
import queueChanges from '../../../../storage/lib/queue_changes.ts'
import {
  getState,
  setPersistedVersion,
} from '../../../../storage/lib/chunk_store/redis.ts'

import { Change, File, Operation } from '@overleaf/editor-core'

describe('latest version', function () {
  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  const userId = 'abcdef0123456789abcdef01'

  // used to provide a limit which forces us to persist all of the changes
  function farFutureLimits() {
    const farFuture = new Date()
    farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
    return {
      minChangeTimestamp: farFuture,
      maxChangeTimestamp: farFuture,
    }
  }

  function getLatestVersion(projectId) {
    return testServer.basicAuthClient.apis.Project.getLatestVersion({
      project_id: projectId,
    })
  }

  it('returns the end version and the metadata of the last change', async function () {
    const projectId = await testProjects.createEmptyProject()
    const lastTimestamp = new Date('2025-01-02T12:00:00.000Z')
    const changes = [
      new Change(
        [Operation.addFile('a.tex', File.fromString('a'))],
        new Date('2025-01-01T12:00:00.000Z'),
        []
      ),
      new Change(
        [Operation.addFile('b.tex', File.fromString('b'))],
        lastTimestamp,
        [],
        undefined,
        [userId]
      ),
    ]
    await persistChanges(projectId, changes, farFutureLimits(), 0)

    const response = await getLatestVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({
      version: 2,
      timestamp: lastTimestamp.toISOString(),
      v2Authors: [userId],
    })
  })

  it("reports the project version, not the latest chunk's change count", async function () {
    const projectId = await testProjects.createEmptyProject()
    const lastTimestamp = new Date('2025-01-02T12:00:00.000Z')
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
          lastTimestamp,
          [],
          undefined,
          [userId]
        ),
      ],
      { maxChunkChanges: 1, ...farFutureLimits() },
      0
    )

    const chunk = await chunkStore.loadLatest(projectId)
    expect(chunk.getStartVersion()).to.equal(1)
    expect(chunk.getChanges().length).to.equal(1)

    const response = await getLatestVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({
      version: 2,
      timestamp: lastTimestamp.toISOString(),
      v2Authors: [userId],
    })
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

    const bufferedTimestamp = new Date('2025-01-02T12:00:00.000Z')
    await queueChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('b.tex', File.createLazyFromBlobs(blob))],
          bufferedTimestamp,
          [],
          undefined,
          [userId]
        ),
      ],
      1
    )
    const state = await getState(projectId)
    expect(state.persistedVersion).to.be.null
    expect(state.headVersion).to.equal(2)

    const response = await getLatestVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({
      version: 2,
      timestamp: bufferedTimestamp.toISOString(),
      v2Authors: [userId],
    })
  })

  it('returns explicit nulls for a project with no changes', async function () {
    const projectId = await testProjects.createEmptyProject()
    const response = await getLatestVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({
      version: 0,
      timestamp: null,
      v2Authors: null,
    })
  })

  it('returns an empty author list for a change with no author', async function () {
    const projectId = await testProjects.createEmptyProject()
    const timestamp = new Date('2025-01-01T12:00:00.000Z')
    await persistChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('a.tex', File.fromString('a'))],
          timestamp,
          []
        ),
      ],
      farFutureLimits(),
      0
    )

    const response = await getLatestVersion(projectId)
    expect(response.status).to.equal(HTTPStatus.OK)
    expect(response.obj).to.deep.equal({
      version: 1,
      timestamp: timestamp.toISOString(),
      v2Authors: [],
    })
  })

  it('refuses to answer rather than report a version behind the head', async function () {
    const projectId = await testProjects.createEmptyProject()
    await queueChanges(
      projectId,
      [
        new Change(
          [Operation.addFile('a.tex', File.fromString('a'))],
          new Date('2025-01-01T12:00:00.000Z'),
          []
        ),
      ],
      0
    )
    await setPersistedVersion(projectId, 1)

    const chunk = await chunkStore.getLatestChunkMetadata(projectId)
    expect(chunk.endVersion).to.equal(0)

    await expectHttpError(
      getLatestVersion(projectId),
      HTTPStatus.INTERNAL_SERVER_ERROR
    )
  })

  it('returns 404 for an unknown project', async function () {
    await expectHttpError(
      getLatestVersion(new ObjectId().toString()),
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
        testServer.client.apis.Project.getLatestVersion({
          project_id: projectId,
        }),
        HTTPStatus.UNAUTHORIZED
      )
    })

    it('accepts basic auth', async function () {
      const response = await getLatestVersion(projectId)
      expect(response.status).to.equal(HTTPStatus.OK)
    })

    it('accepts a JWT for the project', async function () {
      const client = await testServer.createClientForProject(projectId)
      const response = await client.apis.Project.getLatestVersion({
        project_id: projectId,
      })
      expect(response.status).to.equal(HTTPStatus.OK)
    })

    it('rejects a JWT for another project', async function () {
      const otherProjectId = await testProjects.createEmptyProject()
      const client = await testServer.createClientForProject(otherProjectId)
      await expectHttpError(
        client.apis.Project.getLatestVersion({ project_id: projectId }),
        HTTPStatus.FORBIDDEN
      )
    })
  })
})
