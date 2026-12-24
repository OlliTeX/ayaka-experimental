const sinon = require('sinon')
const { expect } = require('chai')
const Settings = require('@overleaf/settings')
const rclientProjectHistory = require('@overleaf/redis-wrapper').createClient(
  Settings.redis.project_history
)
const ProjectHistoryKeys = Settings.redis.project_history.key_schema
const MockWebApi = require('./helpers/MockWebApi')
const DocUpdaterClient = require('./helpers/DocUpdaterClient')
const DocUpdaterApp = require('./helpers/DocUpdaterApp')
const { RequestFailedError } = require('@overleaf/fetch-utils')

describe('Replacing text in a doc', function () {
  before(async function () {
    this.lines = ['one', 'two', 'three', 'two']
    this.version = 42
    this.userId = DocUpdaterClient.randomId()
    sinon.spy(MockWebApi, 'setDocument')
    await DocUpdaterApp.ensureRunning()
  })

  after(function () {
    MockWebApi.setDocument.restore()
  })

  beforeEach(function () {
    this.projectId = DocUpdaterClient.randomId()
    this.docId = DocUpdaterClient.randomId()
    MockWebApi.setDocument.resetHistory()
  })

  async function expectTextMatchError(promise, matches, edit = 0) {
    let error
    try {
      await promise
    } catch (err) {
      error = err
    }
    expect(error).to.be.instanceOf(RequestFailedError)
    expect(error.response.status).to.equal(422)
    expect(JSON.parse(error.body)).to.deep.equal({
      code: 'text_match',
      matches,
      edit,
    })
  }

  for (const otMigrationStage of [0, 1]) {
    describe(`with otMigrationStage ${otMigrationStage}`, function () {
      beforeEach(function () {
        MockWebApi.insertDoc(this.projectId, this.docId, {
          lines: this.lines,
          version: this.version,
          otMigrationStage,
        })
      })

      it('replaces the only match and sends the lines to web', async function () {
        const body = await DocUpdaterClient.replaceInDoc(
          this.projectId,
          this.docId,
          {
            edits: [{ oldText: 'one\ntwo', newText: 'one and a half' }],
            source: 'mcp',
            user_id: this.userId,
          }
        )
        expect(body).to.deep.equal({ rev: '123', replacements: 1 })
        expect(MockWebApi.setDocument).to.have.been.calledWith(
          this.projectId,
          this.docId,
          ['one and a half', 'three', 'two']
        )
      })

      it('replaces every match with replaceAll', async function () {
        const body = await DocUpdaterClient.replaceInDoc(
          this.projectId,
          this.docId,
          {
            edits: [{ oldText: 'two', newText: '2', replaceAll: true }],
            source: 'mcp',
            user_id: this.userId,
          }
        )
        expect(body.replacements).to.equal(2)
        expect(MockWebApi.setDocument).to.have.been.calledWith(
          this.projectId,
          this.docId,
          ['one', '2', 'three', '2']
        )
      })

      it('refuses several matches without replaceAll', async function () {
        await expectTextMatchError(
          DocUpdaterClient.replaceInDoc(this.projectId, this.docId, {
            edits: [{ oldText: 'two', newText: '2' }],
            source: 'mcp',
            user_id: this.userId,
          }),
          2
        )
        expect(MockWebApi.setDocument).not.to.have.been.called
      })

      it('applies several edits in order', async function () {
        const body = await DocUpdaterClient.replaceInDoc(
          this.projectId,
          this.docId,
          {
            edits: [
              { oldText: 'three', newText: '3' },
              { oldText: 'two\n3', newText: 'two and three' },
            ],
            source: 'mcp',
            user_id: this.userId,
          }
        )
        expect(body.replacements).to.equal(2)
        expect(MockWebApi.setDocument).to.have.been.calledWith(
          this.projectId,
          this.docId,
          ['one', 'two and three', 'two']
        )
      })

      it('sends the history updates as external updates from the source', async function () {
        await DocUpdaterClient.replaceInDoc(this.projectId, this.docId, {
          edits: [{ oldText: 'three', newText: '3' }],
          source: 'mcp',
          user_id: this.userId,
        })
        const updates = await rclientProjectHistory.lrange(
          ProjectHistoryKeys.projectHistoryOps({ project_id: this.projectId }),
          0,
          -1
        )
        expect(updates).not.to.be.empty
        for (const update of updates) {
          const { meta } = JSON.parse(update)
          expect(meta.type).to.equal('external')
          expect(meta.source).to.equal('mcp')
        }
      })

      it('refuses all the edits when one does not match', async function () {
        await expectTextMatchError(
          DocUpdaterClient.replaceInDoc(this.projectId, this.docId, {
            edits: [
              { oldText: 'three', newText: '3' },
              { oldText: 'three', newText: 'again' },
            ],
            source: 'mcp',
            user_id: this.userId,
          }),
          0,
          1
        )
        expect(MockWebApi.setDocument).not.to.have.been.called
      })

      it('refuses text that does not match', async function () {
        await expectTextMatchError(
          DocUpdaterClient.replaceInDoc(this.projectId, this.docId, {
            edits: [{ oldText: 'four', newText: '4', replaceAll: true }],
            source: 'mcp',
            user_id: this.userId,
          }),
          0
        )
        expect(MockWebApi.setDocument).not.to.have.been.called
      })
    })
  }

  describe('with an update pending for a loaded doc', function () {
    beforeEach(async function () {
      MockWebApi.insertDoc(this.projectId, this.docId, {
        lines: this.lines,
        version: this.version,
      })
      await DocUpdaterClient.preloadDoc(this.projectId, this.docId)
      await DocUpdaterClient.sendUpdate(this.projectId, this.docId, {
        op: [{ i: 'one and a half\n', p: 4 }],
        v: this.version,
      })
    })

    it('applies the pending update before matching the text', async function () {
      const body = await DocUpdaterClient.replaceInDoc(
        this.projectId,
        this.docId,
        {
          edits: [{ oldText: 'one and a half', newText: '1.5' }],
          source: 'mcp',
          user_id: this.userId,
        }
      )
      expect(body.replacements).to.equal(1)
      const doc = await DocUpdaterClient.getDoc(this.projectId, this.docId)
      expect(doc.lines).to.deep.equal(['one', '1.5', 'two', 'three', 'two'])
      expect(doc.version).to.equal(this.version + 2)
    })
  })
})
