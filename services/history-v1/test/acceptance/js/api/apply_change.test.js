import { expect } from 'chai'
import HTTPStatus from 'http-status'
import fetch from 'node-fetch'
import sinon from 'sinon'
import cleanup from '../storage/support/cleanup.js'
import * as fixtures from '../storage/support/fixtures.js'
import * as testProjects from './support/test_projects.js'
import * as testServer from './support/test_server.js'
import * as redisSupport from '../storage/support/redis.js'
import * as projectReferencesQueue from './support/project_references_queue.js'
import projectImportController from '../../../../api/controllers/project_import.ts'
import * as storage from '../../../../storage/index.ts'
const chunkStore = storage.chunkStore

import { File, Operation } from '@overleaf/editor-core'

const EDITOR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const OTHER_EDITOR_ID = '9c858901-8a57-4791-81fe-4c455b099bc9'
const USER_ID = 'abcdef0123456789abcdef01'
const OTHER_USER_ID = 'abcdef0123456789abcdef02'
const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a7b'

describe('apply change', function () {
  beforeEach(cleanup.everything)
  beforeEach(fixtures.create)

  beforeEach('use a buffer-backed history level', function () {
    // The endpoint needs a buffer-backed level, and the run's default is 0, so
    // stub it per test.
    sinon
      .stub(projectImportController.rollout, 'getHistoryBufferLevelOptions')
      .returns({ historyBufferLevel: 4, forcePersistBuffer: false })
  })
  afterEach(sinon.restore)

  // Raw JSON, as real-time submits it, rather than built through Change.
  function change(operations, overrides = {}) {
    return {
      operations,
      timestamp: overrides.timestamp || '2025-01-02T03:04:05.678Z',
      v2Authors: [overrides.userId === undefined ? USER_ID : overrides.userId],
      origin:
        overrides.origin === undefined
          ? {
              kind: 'editor',
              historyClientId: overrides.historyClientId || EDITOR_ID,
            }
          : overrides.origin,
    }
  }

  const CONTENT = 'content'

  // Uploaded per project first, as a client does, since files are sent by hash.
  let blobHash

  async function createProjectWithBlob() {
    const id = await testProjects.createEmptyProject()
    const blob = await new storage.BlobStore(id).putString(CONTENT)
    blobHash = blob.getHash()
    return id
  }

  function addFile(pathname) {
    return Operation.addFile(pathname, File.fromHash(blobHash)).toRaw()
  }

  async function applyChange(historyId, rawChange, baseVersion) {
    const response = await fetch(
      testServer.url(`/api/projects/${historyId}/changes/apply`),
      {
        method: 'POST',
        body: JSON.stringify({
          projectId: PROJECT_ID,
          baseVersion,
          change: rawChange,
        }),
        headers: {
          'Content-Type': 'application/json',
          Authorization: testServer.basicAuthHeader,
        },
      }
    )
    const text = await response.text()
    let body
    try {
      body = JSON.parse(text)
    } catch (err) {
      body = null
    }
    if (response.status >= 500) {
      // Express renders a 500 as HTML, so print it rather than leave only a
      // bare status mismatch.
      // eslint-disable-next-line no-console
      console.error('history-v1 returned %d: %s', response.status, text)
    }
    return { status: response.status, body }
  }

  async function readChanges(historyId) {
    const { changes } = await chunkStore.getChangesSinceVersion(historyId, 0)
    return changes
  }

  it('applies a change at the head version', async function () {
    const historyId = await createProjectWithBlob()

    const { status, body } = await applyChange(
      historyId,
      change([addFile('main.tex')]),
      0
    )

    expect(status).to.equal(HTTPStatus.CREATED)
    expect(body.status).to.equal('applied')
    expect(body.latestVersion).to.equal(1)
    expect(await readChanges(historyId)).to.have.length(1)
  })

  describe('returning the change as written', function () {
    const COMMENT_ID = '65b9d7fb2a1b2c3d4e5f6a80'
    const RESOLVED = { userId: USER_ID, ts: '2025-01-02T03:04:06.000Z' }
    let historyId

    beforeEach(async function () {
      historyId = await createProjectWithBlob()
      const { status } = await applyChange(
        historyId,
        change([
          addFile('main.tex'),
          {
            pathname: 'main.tex',
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 3 }],
          },
        ]),
        0
      )
      expect(status).to.equal(HTTPStatus.CREATED)
    })

    it('returns the change unchanged when nothing landed first', async function () {
      const resolve = {
        pathname: 'main.tex',
        commentId: COMMENT_ID,
        resolved: RESOLVED,
      }

      const { body } = await applyChange(
        historyId,
        change([resolve], { timestamp: '2025-01-02T03:04:06.000Z' }),
        1
      )

      expect(body.status).to.equal('applied')
      expect(body.change.operations).to.deep.equal([resolve])
    })

    it('leaves out a resolve on a comment another change deleted', async function () {
      const deleted = await applyChange(
        historyId,
        change([{ pathname: 'main.tex', deleteComment: COMMENT_ID }], {
          historyClientId: OTHER_EDITOR_ID,
          timestamp: '2025-01-02T03:04:06.000Z',
        }),
        1
      )
      expect(deleted.status).to.equal(HTTPStatus.CREATED)

      // Still built against version 1, before the delete.
      const { body } = await applyChange(
        historyId,
        change(
          [
            { pathname: 'main.tex', commentId: COMMENT_ID, resolved: RESOLVED },
            { pathname: 'main.tex', textOperation: [3, 'x', 4] },
          ],
          { timestamp: '2025-01-02T03:04:07.000Z' }
        ),
        1
      )

      expect(body.status).to.equal('applied')
      expect(body.change.operations).to.deep.equal([
        { pathname: 'main.tex', noOp: true },
        { pathname: 'main.tex', textOperation: [3, 'x', 4] },
      ])
    })

    it('returns the change as written when a rebased change is resent', async function () {
      await applyChange(
        historyId,
        change([{ pathname: 'main.tex', deleteComment: COMMENT_ID }], {
          historyClientId: OTHER_EDITOR_ID,
          timestamp: '2025-01-02T03:04:06.000Z',
        }),
        1
      )
      const ours = change(
        [
          { pathname: 'main.tex', commentId: COMMENT_ID, resolved: RESOLVED },
          { pathname: 'main.tex', textOperation: [3, 'x', 4] },
        ],
        { timestamp: '2025-01-02T03:04:07.000Z' }
      )
      const first = await applyChange(historyId, ours, 1)
      expect(first.body.status).to.equal('applied')

      // As after a lost response: the same change, on the same base version.
      const { body } = await applyChange(historyId, ours, 1)

      expect(body.status).to.equal('dedupe')
      expect(body.change.operations).to.deep.equal([
        { pathname: 'main.tex', noOp: true },
        { pathname: 'main.tex', textOperation: [3, 'x', 4] },
      ])
    })
  })

  it('records the mongo project id with the queued change', async function () {
    const historyId = await createProjectWithBlob()

    await applyChange(historyId, change([addFile('main.tex')]), 0)

    const { mongoProjectId } =
      await storage.redisBuffer.getNonPersistedChangesWithLastQueuedTime(
        historyId,
        0
      )
    expect(mongoProjectId).to.equal(PROJECT_ID)
  })

  it('rebases a change when another landed first', async function () {
    const historyId = await createProjectWithBlob()
    await applyChange(historyId, change([addFile('theirs.tex')]), 0)

    // Still built against version 0, but the head has moved to 1.
    const { status, body } = await applyChange(
      historyId,
      change([addFile('ours.tex')], { timestamp: '2025-01-02T03:04:06.000Z' }),
      0
    )

    expect(status).to.equal(HTTPStatus.CREATED)
    expect(body.status).to.equal('applied')
    expect(body.latestVersion).to.equal(2)
    const changes = await readChanges(historyId)
    expect(changes).to.have.length(2)
  })

  it('reports a change that was rebased down to nothing', async function () {
    const historyId = await createProjectWithBlob()
    await applyChange(historyId, change([addFile('main.tex')]), 0)

    // Same pathname: the transform favours the change that landed first,
    // leaving ours empty.
    const { status, body } = await applyChange(
      historyId,
      change([addFile('main.tex')], {
        historyClientId: OTHER_EDITOR_ID,
        timestamp: '2025-01-02T03:04:07.000Z',
      }),
      0
    )

    expect(status).to.equal(HTTPStatus.OK)
    expect(body).to.deep.equal({ status: 'no-op', latestVersion: 1 })
    expect(await readChanges(historyId)).to.have.length(1)
  })

  describe('recognising a resend', function () {
    let historyId
    let ours

    beforeEach(async function () {
      historyId = await createProjectWithBlob()
      ours = change([addFile('ours.tex')])
      // Land ours, then move the head on, so a resend arrives at a stale
      // version.
      await applyChange(historyId, ours, 0)
      await applyChange(
        historyId,
        change([addFile('theirs.tex')], {
          historyClientId: OTHER_EDITOR_ID,
          timestamp: '2025-01-02T03:05:00.000Z',
        }),
        1
      )
    })

    it('does not apply it twice', async function () {
      const { status, body } = await applyChange(historyId, ours, 0)

      expect(status).to.equal(HTTPStatus.OK)
      expect(body.status).to.equal('dedupe')
      expect(body.latestVersion).to.equal(2)
      expect(await readChanges(historyId)).to.have.length(2)
    })

    it('applies a change from another editor sharing the author and timestamp', async function () {
      // Two tabs of one user, or two anonymous editors, can share an author
      // and millisecond; a false dedupe would silently drop an edit.
      const { status, body } = await applyChange(
        historyId,
        change([addFile('other-tab.tex')], {
          historyClientId: OTHER_EDITOR_ID,
        }),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      expect(body.status).to.equal('applied')
      expect(await readChanges(historyId)).to.have.length(3)
    })

    it('applies a change from another author sharing the historyClientId', async function () {
      // A forged historyClientId must not let one account suppress another's change.
      const { status, body } = await applyChange(
        historyId,
        change([addFile('other-user.tex')], { userId: OTHER_USER_ID }),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      expect(body.status).to.equal('applied')
    })

    it('applies a change with the same historyClientId and author but a later timestamp', async function () {
      const { status, body } = await applyChange(
        historyId,
        change([addFile('later.tex')], {
          timestamp: '2025-01-02T03:06:00.000Z',
        }),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      expect(body.status).to.equal('applied')
    })

    it('applies a change whose origin is not the editor', async function () {
      // A Dropbox sync or a resync must never be mistaken for a client's change.
      const { status, body } = await applyChange(
        historyId,
        change([addFile('dropbox.tex')], { origin: { kind: 'dropbox' } }),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      expect(body.status).to.equal('applied')
    })
  })

  it('rejects a project that is not buffer backed', async function () {
    projectImportController.rollout.getHistoryBufferLevelOptions.returns({
      historyBufferLevel: 0,
      forcePersistBuffer: false,
    })
    const historyId = await createProjectWithBlob()

    const { status } = await applyChange(
      historyId,
      change([addFile('main.tex')]),
      0
    )

    expect(status).to.equal(HTTPStatus.CONFLICT)
  })

  it('rejects a base version the project never had', async function () {
    const historyId = await createProjectWithBlob()

    const { status } = await applyChange(
      historyId,
      change([addFile('main.tex')]),
      42
    )

    expect(status).to.equal(HTTPStatus.CONFLICT)
  })

  it('rejects a file given by content rather than by hash', async function () {
    // Queueing it would succeed and then break the persist worker for the whole
    // project: draining the buffer loads files lazily, and inline content cannot
    // be loaded that way. Clients upload the blob first and reference the hash.
    const historyId = await createProjectWithBlob()

    const { status } = await applyChange(
      historyId,
      change([{ pathname: 'inline.tex', file: { content: 'hello' } }]),
      0
    )

    expect(status).to.equal(HTTPStatus.UNPROCESSABLE_ENTITY)
  })

  describe('what a file says about itself', function () {
    // Lengths come from the blob. A client that sends one is refused rather
    // than corrected, so it never believes its value was accepted.
    it('takes the length from the blob when the client sends none', async function () {
      const historyId = await createProjectWithBlob()

      const { status } = await applyChange(
        historyId,
        change([{ pathname: 'main.tex', file: { hash: blobHash } }]),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      const [applied] = await readChanges(historyId)
      expect(applied.toRaw().operations[0].file).to.deep.equal({
        hash: blobHash,
        stringLength: CONTENT.length,
      })
    })

    it('refuses a stringLength the client sent', async function () {
      const historyId = await createProjectWithBlob()

      const { status } = await applyChange(
        historyId,
        change([
          {
            pathname: 'main.tex',
            file: { hash: blobHash, stringLength: 9999 },
          },
        ]),
        0
      )

      expect(status).to.equal(HTTPStatus.UNPROCESSABLE_ENTITY)
      expect(await readChanges(historyId)).to.have.length(0)
    })

    it('refuses a byteLength the client sent', async function () {
      // The one that would make an editable doc binary, and stop it being a doc.
      const historyId = await createProjectWithBlob()

      const { status } = await applyChange(
        historyId,
        change([
          {
            pathname: 'main.tex',
            file: { hash: blobHash, byteLength: 4096 },
          },
        ]),
        0
      )

      expect(status).to.equal(HTTPStatus.UNPROCESSABLE_ENTITY)
      expect(await readChanges(historyId)).to.have.length(0)
    })

    it('keeps the metadata, which no blob can answer for', async function () {
      const historyId = await createProjectWithBlob()
      const metadata = { provider: 'url', url: 'https://example.com/x.bib' }

      const { status } = await applyChange(
        historyId,
        change([{ pathname: 'ref.bib', file: { hash: blobHash, metadata } }]),
        0
      )

      expect(status).to.equal(HTTPStatus.CREATED)
      const [applied] = await readChanges(historyId)
      expect(applied.toRaw().operations[0].file).to.deep.equal({
        hash: blobHash,
        stringLength: CONTENT.length,
        metadata,
      })
    })

    it('rejects a hash the project has no blob for', async function () {
      const historyId = await createProjectWithBlob()

      const { status } = await applyChange(
        historyId,
        change([{ pathname: 'main.tex', file: { hash: 'a'.repeat(40) } }]),
        0
      )

      expect(status).to.equal(HTTPStatus.UNPROCESSABLE_ENTITY)
      expect(await readChanges(historyId)).to.have.length(0)
    })
  })

  it('rejects an operation that cannot be applied', async function () {
    const historyId = await createProjectWithBlob()

    // Editing a file that does not exist.
    const { status } = await applyChange(
      historyId,
      change([{ pathname: 'missing.tex', textOperation: ['hello'] }]),
      0
    )

    expect(status).to.equal(HTTPStatus.UNPROCESSABLE_ENTITY)
  })

  // Operation-less changes are accepted here, as importChanges accepts them;
  // real-time's rpc schema rules them out (see ApplyHistoryOtTests).

  describe('announcing on editor-events', function () {
    let subscriber
    let messages

    beforeEach(async function () {
      messages = []
      subscriber = redisSupport.rclient.duplicate()
      await subscriber.subscribe('editor-events')
      subscriber.on('message', (channel, message) => {
        messages.push(JSON.parse(message))
      })
    })

    afterEach(async function () {
      await subscriber.unsubscribe('editor-events')
      await subscriber.quit()
    })

    it('announces an applied change with the submitting client id', async function () {
      const historyId = await createProjectWithBlob()

      await applyChange(historyId, change([addFile('main.tex')]), 0)

      // Give the publish a moment to arrive.
      await new Promise(resolve => setTimeout(resolve, 200))

      const announced = messages.filter(
        m => m.message === 'historyOtUpdateApplied'
      )
      expect(announced).to.have.length(1)
      expect(announced[0].project_id).to.equal(PROJECT_ID)
      expect(announced[0].baseVersion).to.equal(0)
      expect(announced[0].change.operations).to.have.length(1)
      expect(announced[0]._id).to.be.a('string')
      // Includes the lengths the client did not send, so a subscriber resolves
      // nothing by hash.
      expect(announced[0].change.operations[0].file).to.deep.equal({
        hash: blobHash,
        stringLength: CONTENT.length,
      })
    })

    it('announces nothing when nothing was written', async function () {
      const historyId = await createProjectWithBlob()
      const ours = change([addFile('main.tex')])
      await applyChange(historyId, ours, 0)
      await new Promise(resolve => setTimeout(resolve, 200))
      messages.length = 0

      const { body } = await applyChange(historyId, ours, 0)
      await new Promise(resolve => setTimeout(resolve, 200))

      expect(body.status).to.equal('dedupe')
      expect(messages.filter(m => m.message === 'historyOtUpdateApplied')).to.be
        .empty
    })
  })

  describe('queueing a project references index', function () {
    beforeEach(async function () {
      await projectReferencesQueue.clear(PROJECT_ID)
    })

    it('queues a run when a bib file is added', async function () {
      const historyId = await createProjectWithBlob()

      await applyChange(historyId, change([addFile('refs.bib')]), 0)

      const job = await projectReferencesQueue.settledJob(PROJECT_ID)
      expect(job.data).to.deep.equal({
        projectId: PROJECT_ID,
        trigger: 'history',
      })
    })

    it('queues a run when a bib file is renamed to something else', async function () {
      const historyId = await createProjectWithBlob()
      await applyChange(historyId, change([addFile('refs.bib')]), 0)
      await projectReferencesQueue.clear(PROJECT_ID)

      await applyChange(
        historyId,
        change([Operation.moveFile('refs.bib', 'refs.txt').toRaw()]),
        1
      )

      expect(await projectReferencesQueue.settledJob(PROJECT_ID)).to.exist
    })

    it('does not queue a run for a file that is not a bib file', async function () {
      const historyId = await createProjectWithBlob()

      await applyChange(historyId, change([addFile('main.tex')]), 0)

      expect(await projectReferencesQueue.settledJob(PROJECT_ID)).to.be.null
    })
  })
})
