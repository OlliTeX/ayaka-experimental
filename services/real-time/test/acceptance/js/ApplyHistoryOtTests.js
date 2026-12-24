import { expect } from 'chai'
import settings from '@overleaf/settings'
import RealTimeClient from './helpers/RealTimeClient.js'
import FixturesManager from './helpers/FixturesManager.js'
import MockHistoryV1Server from './helpers/MockHistoryV1Server.js'

const EDITOR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const OTHER_EDITOR_ID = 'aaaaaaaa-4f89-41d3-9a0c-0305e82c3301'
const HISTORY_ID = '65b9d7fb2a1b2c3d4e5f6a7b'
const MIGRATED_STAGE = 11
// The op schemas require real ObjectIds and full tracking props.
const COMMENT_ID = '65b9d7fb2a1b2c3d4e5f6a7e'
const OTHER_USER_ID = '65b9d7fb2a1b2c3d4e5f6a7f'

function trackedInsertion(userId) {
  return {
    pathname: 'main.tex',
    textOperation: [
      3,
      {
        i: 'inserted',
        tracking: { type: 'insert', userId, ts: '2025-01-02T03:04:05.678Z' },
      },
    ],
  }
}

function trackedDeletion(userId) {
  return {
    pathname: 'main.tex',
    textOperation: [
      {
        r: 3,
        tracking: { type: 'delete', userId, ts: '2025-01-02T03:04:05.678Z' },
      },
    ],
  }
}

const BLOB_HASH = 'a'.repeat(40)

// By hash alone, as a client sends it; history reads the length off the blob.
function addFileChange(pathname = 'new.tex') {
  return {
    operations: [{ pathname, file: { hash: BLOB_HASH } }],
    timestamp: '2025-01-02T03:04:05.678Z',
  }
}

function addCommentChange() {
  return {
    operations: [
      {
        pathname: 'main.tex',
        commentId: COMMENT_ID,
        ranges: [{ pos: 0, length: 1 }],
      },
    ],
    timestamp: '2025-01-02T03:04:05.678Z',
  }
}

describe('applyHistoryOt', function () {
  before(function (done) {
    MockHistoryV1Server.run(done)
  })

  beforeEach(function () {
    MockHistoryV1Server.reset()
  })

  async function setUpClient({
    privilegeLevel = 'readAndWrite',
    otMigrationStage = MIGRATED_STAGE,
    historyClientId = EDITOR_ID,
    userMetadata,
  } = {}) {
    const { project_id: projectId, user_id: userId } = await new Promise(
      (resolve, reject) => {
        FixturesManager.setUpProject(
          {
            privilegeLevel,
            otMigrationStage,
            historyId: HISTORY_ID,
            userMetadata,
          },
          (err, data) => (err ? reject(err) : resolve(data))
        )
      }
    )
    const { client } = await RealTimeClient.promises.connect(projectId, {
      historyClientId,
    })
    return { client, projectId, userId }
  }

  function apply(client, change, baseVersion = 0) {
    return new Promise(resolve => {
      client.emit('applyHistoryOt', change, baseVersion, (err, result) =>
        resolve({ err, result })
      )
    })
  }

  describe('on a migrated project', function () {
    it('forwards the change with the author and editor id stamped', async function () {
      const { client, projectId, userId } = await setUpClient()

      const { err } = await apply(client, addFileChange(), 3)

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.calledOnce
      const [historyId, body] = MockHistoryV1Server.applyChange.firstCall.args
      expect(historyId).to.equal(HISTORY_ID)
      expect(body.projectId).to.equal(projectId)
      expect(body.baseVersion).to.equal(3)
      expect(body.change.v2Authors).to.deep.equal([userId])
      expect(body.change.origin).to.deep.equal({
        kind: 'editor',
        historyClientId: EDITOR_ID,
      })
    })

    it('passes the outcome back on the callback', async function () {
      const { client } = await setUpClient()
      const change = addFileChange()
      MockHistoryV1Server.response = {
        status: 200,
        body: { status: 'dedupe', latestVersion: 9, change },
      }

      const { err, result } = await apply(client, change)

      expect(err).to.not.exist
      expect(result).to.deep.equal({ status: 'dedupe', latestVersion: 9 })
    })

    it('rejects a read-only client', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'readOnly' })

      const { err } = await apply(client, addFileChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('lets an editor add a comment', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, addCommentChange())

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.called
    })

    // TODO(history-ot reviewers): unskip once reviewing works where the file tree is in history.
    // eslint-disable-next-line mocha/no-pending-tests
    it.skip('lets a read-only client add a comment', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'readOnly' })

      const { err } = await apply(client, addCommentChange())

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.called
    })

    it('rejects a read-only client adding a comment', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'readOnly' })

      const { err } = await apply(client, addCommentChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a restricted read-only client adding a comment', async function () {
      const { client } = await setUpClient({
        privilegeLevel: 'readOnly',
        userMetadata: { isRestrictedUser: true },
      })

      const { err } = await apply(client, addCommentChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a reviewer adding a comment', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'review' })

      const { err } = await apply(client, addCommentChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('lets an editor make a tracked change', async function () {
      const { client, userId } = await setUpClient()

      const { err } = await apply(client, {
        operations: [trackedInsertion(userId)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.called
    })

    // TODO(history-ot reviewers): unskip once reviewing works where the file tree is in history.
    // eslint-disable-next-line mocha/no-pending-tests
    it.skip('lets a reviewer make a tracked change', async function () {
      const { client, userId } = await setUpClient({ privilegeLevel: 'review' })

      const { err } = await apply(client, {
        operations: [trackedInsertion(userId)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.called
    })

    // TODO(history-ot reviewers): unskip once reviewing works where the file
    // tree is in history; until then it passes whatever the author check does.
    // eslint-disable-next-line mocha/no-pending-tests
    it.skip('does not let a reviewer make a tracked change as another user', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'review' })

      const { err } = await apply(client, {
        operations: [trackedInsertion(OTHER_USER_ID)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a reviewer making a tracked change', async function () {
      const { client, userId } = await setUpClient({ privilegeLevel: 'review' })

      const { err } = await apply(client, {
        operations: [trackedInsertion(userId)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('does not let an editor make a tracked insertion as another user', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [trackedInsertion(OTHER_USER_ID)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('does not let an editor make a tracked deletion as another user', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [trackedDeletion(OTHER_USER_ID)],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it("lets an editor accept another user's tracked change", async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [
          {
            pathname: 'main.tex',
            textOperation: [{ r: 3, tracking: { type: 'none' } }],
          },
        ],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err).to.not.exist
      expect(MockHistoryV1Server.applyChange).to.have.been.called
    })

    it('does not let a reviewer make a permanent edit', async function () {
      const { client } = await setUpClient({ privilegeLevel: 'review' })

      const { err } = await apply(client, addFileChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a client that presented no historyClientId', async function () {
      // The connection is still allowed; only this rpc needs the id.
      const { client } = await setUpClient({ historyClientId: null })

      const { err } = await apply(client, addFileChange())

      expect(err.code).to.equal('MissingHistoryClientId')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a malformed historyClientId the same way', async function () {
      const { client } = await setUpClient({ historyClientId: 'not-a-uuid' })

      const { err } = await apply(client, addFileChange())

      expect(err.code).to.equal('MissingHistoryClientId')
    })

    it('rejects a file that carries its own length', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [
          { pathname: 'new.tex', file: { hash: BLOB_HASH, stringLength: 5 } },
        ],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a file given by content rather than by hash', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [{ pathname: 'new.tex', file: { content: 'hello' } }],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects applyOtUpdate', async function () {
      // history-v1, not document-updater, is the writer for this project.
      const { client } = await setUpClient()

      const err = await new Promise(resolve => {
        client.emit(
          'applyOtUpdate',
          '65b9d7fb2a1b2c3d4e5f6a7c',
          { op: [{ i: 'foo', p: 0 }], v: 1 },
          resolve
        )
      })

      expect(err.code).to.equal('HistoryOTMigrated')
    })
  })

  describe('on a project that has not migrated', function () {
    it('rejects applyHistoryOt', async function () {
      const { client } = await setUpClient({ otMigrationStage: 0 })

      const { err } = await apply(client, addFileChange())

      expect(err.code).to.equal('HistoryOTNotMigrated')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })
  })

  describe('when history-v1 refuses the change', function () {
    // The frontend decides whether to resend from the error code alone, so
    // every failure needs one.
    async function codeFor(status) {
      const { client } = await setUpClient()
      MockHistoryV1Server.response = { status, body: undefined }

      const { err, result } = await apply(client, addFileChange())

      expect(result).to.not.exist
      return err.code
    }

    it('reports a conflict as needing a resync', async function () {
      expect(await codeFor(409)).to.equal('HistoryResyncNeeded')
    })

    it('reports a 403 as history being unavailable', async function () {
      expect(await codeFor(403)).to.equal('HistoryUnavailable')
    })

    it('reports a rejected change as invalid', async function () {
      expect(await codeFor(422)).to.equal('InvalidChange')
    })

    it('reports a missing project', async function () {
      expect(await codeFor(404)).to.equal('ProjectNotFound')
    })

    it('reports a server error as history being unavailable', async function () {
      // The one code the frontend resends: the change did not land.
      expect(await codeFor(500)).to.equal('HistoryUnavailable')
    })

    it('does not retry a response', async function () {
      const { client } = await setUpClient()
      MockHistoryV1Server.response = { status: 500, body: undefined }

      await apply(client, addFileChange())

      expect(MockHistoryV1Server.applyChange).to.have.been.calledOnce
    })
  })

  describe('when a change fails on a project with another client connected', function () {
    // Both users can write; the sender's privilege is set per test.
    async function setUpOtherClient(projectId) {
      await new Promise((resolve, reject) => {
        FixturesManager.setUpProject(
          {
            project_id: projectId,
            privilegeLevel: 'readAndWrite',
            otMigrationStage: MIGRATED_STAGE,
            historyId: HISTORY_ID,
          },
          (err, data) => (err ? reject(err) : resolve(data))
        )
      })
      const { client } = await RealTimeClient.promises.connect(projectId, {
        historyClientId: OTHER_EDITOR_ID,
      })
      return client
    }

    // Nothing is sent for a failed write, so the only proof that the other
    // client gets nothing, and that nobody is disconnected, is outwaiting it.
    function watch(client) {
      const events = []
      const onError = payload => events.push(['otUpdateError', payload])
      const onApplied = payload =>
        events.push(['historyOtUpdateApplied', payload])
      let disconnected = false
      const onDisconnect = () => (disconnected = true)
      client.on('otUpdateError', onError)
      client.on('historyOtUpdateApplied', onApplied)
      client.on('disconnect', onDisconnect)
      return {
        settle: () => new Promise(resolve => setTimeout(resolve, 250)),
        events,
        wasDisconnected: () => disconnected,
      }
    }

    it('reports a gate refusal to the sender only, and disconnects nobody', async function () {
      const { client: sender, projectId } = await setUpClient({
        privilegeLevel: 'review',
      })
      const other = await setUpOtherClient(projectId)
      const otherWatch = watch(other)
      const senderWatch = watch(sender)

      const { err } = await apply(sender, addFileChange())

      expect(err.code).to.equal('ChangeNotAllowed')
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called

      await otherWatch.settle()

      expect(otherWatch.events).to.deep.equal([])
      expect(otherWatch.wasDisconnected()).to.equal(false)
      expect(senderWatch.wasDisconnected()).to.equal(false)
    })

    it('reports an invalid change to the sender only, and disconnects nobody', async function () {
      const { client: sender, projectId } = await setUpClient()
      const other = await setUpOtherClient(projectId)
      const otherWatch = watch(other)
      const senderWatch = watch(sender)
      MockHistoryV1Server.response = { status: 422, body: undefined }

      const { err } = await apply(sender, addFileChange())

      expect(err.code).to.equal('InvalidChange')

      await otherWatch.settle()

      expect(otherWatch.events).to.deep.equal([])
      expect(otherWatch.wasDisconnected()).to.equal(false)
      expect(senderWatch.wasDisconnected()).to.equal(false)
    })

    it('reports a server error to the sender only, and disconnects nobody', async function () {
      const { client: sender, projectId } = await setUpClient()
      const other = await setUpOtherClient(projectId)
      const otherWatch = watch(other)
      const senderWatch = watch(sender)
      MockHistoryV1Server.response = { status: 500, body: undefined }

      const { err } = await apply(sender, addFileChange())

      expect(err.code).to.equal('HistoryUnavailable')

      await otherWatch.settle()

      expect(otherWatch.events).to.deep.equal([])
      expect(otherWatch.wasDisconnected()).to.equal(false)
      expect(senderWatch.wasDisconnected()).to.equal(false)
    })
  })

  describe('when the write outcome is unknown', function () {
    let applyHistoryOtTimeoutMs
    beforeEach(function () {
      applyHistoryOtTimeoutMs = settings.applyHistoryOtTimeoutMs
    })
    afterEach(function () {
      settings.applyHistoryOtTimeoutMs = applyHistoryOtTimeoutMs
    })

    it('resolves to what the retry finds after a transport fault on the first attempt', async function () {
      const { client } = await setUpClient()
      const change = addFileChange()
      MockHistoryV1Server.responses = [
        { drop: true },
        { status: 200, body: { status: 'dedupe', latestVersion: 9, change } },
      ]

      const { err, result } = await apply(client, change)

      expect(err).to.not.exist
      expect(result).to.deep.equal({ status: 'dedupe', latestVersion: 9 })
      expect(MockHistoryV1Server.applyChange).to.have.been.calledTwice
    })

    it('reports a coded timeout and does not disconnect the client', async function () {
      settings.applyHistoryOtTimeoutMs = 200
      const { client } = await setUpClient()
      let disconnected = false
      client.on('disconnect', () => (disconnected = true))
      MockHistoryV1Server.response = { hang: true }

      const { err, result } = await apply(client, addFileChange())

      expect(result).to.not.exist
      expect(err.code).to.equal('HistoryTimeout')
      expect(disconnected).to.equal(false)
    })
  })

  describe('validation', function () {
    it('rejects a change that supplies its own author', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        ...addFileChange(),
        v2Authors: ['65b9d7fb2a1b2c3d4e5f6a7d'],
      })

      expect(err.message).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a change that supplies its own origin', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        ...addFileChange(),
        origin: { kind: 'dropbox' },
      })

      expect(err.message).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a change with no operations', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, {
        operations: [],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.message).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects an operation that is both a text edit and a comment', async function () {
      // The op union is strict, so a shape that would be applied as a text edit but reads as a comment never reaches the privilege check.
      const { client } = await setUpClient({ privilegeLevel: 'readOnly' })

      const { err } = await apply(client, {
        operations: [
          {
            pathname: 'main.tex',
            textOperation: ['permanent'],
            commentId: COMMENT_ID,
            ranges: [{ pos: 0, length: 1 }],
          },
        ],
        timestamp: '2025-01-02T03:04:05.678Z',
      })

      expect(err.message).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })

    it('rejects a negative base version', async function () {
      const { client } = await setUpClient()

      const { err } = await apply(client, addFileChange(), -1)

      expect(err.message).to.exist
      expect(MockHistoryV1Server.applyChange).to.not.have.been.called
    })
  })
})
