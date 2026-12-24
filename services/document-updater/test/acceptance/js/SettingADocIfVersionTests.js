const sinon = require('sinon')
const { expect } = require('chai')
const MockWebApi = require('./helpers/MockWebApi')
const DocUpdaterClient = require('./helpers/DocUpdaterClient')
const DocUpdaterApp = require('./helpers/DocUpdaterApp')
const { RequestFailedError } = require('@overleaf/fetch-utils')

describe('Setting a doc if it is at a version', function () {
  before(async function () {
    this.lines = ['one', 'two', 'three']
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

  async function expectVersionMismatch(promise, version) {
    let error
    try {
      await promise
    } catch (err) {
      error = err
    }
    expect(error).to.be.instanceOf(RequestFailedError)
    expect(error.response.status).to.equal(409)
    expect(JSON.parse(error.body)).to.deep.equal({
      code: 'version_mismatch',
      version,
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

      it('sets the lines at the current version and sends them to web', async function () {
        const body = await DocUpdaterClient.setDocIfVersion(
          this.projectId,
          this.docId,
          {
            lines: ['one', '2', 'three'],
            version: this.version,
            source: 'mcp',
            user_id: this.userId,
          }
        )
        expect(body.version).to.equal(this.version + 1)
        expect(MockWebApi.setDocument).to.have.been.calledWith(
          this.projectId,
          this.docId,
          ['one', '2', 'three'],
          this.version + 1
        )
      })

      it('returns the version of a loaded doc after the change', async function () {
        await DocUpdaterClient.preloadDoc(this.projectId, this.docId)
        const body = await DocUpdaterClient.setDocIfVersion(
          this.projectId,
          this.docId,
          {
            lines: ['one', '2', 'three'],
            version: this.version,
            source: 'mcp',
            user_id: this.userId,
          }
        )
        const doc = await DocUpdaterClient.getDoc(this.projectId, this.docId)
        expect(doc.lines).to.deep.equal(['one', '2', 'three'])
        expect(body.version).to.equal(doc.version)
      })

      it('keeps the version for unchanged lines', async function () {
        const body = await DocUpdaterClient.setDocIfVersion(
          this.projectId,
          this.docId,
          {
            lines: this.lines,
            version: this.version,
            source: 'mcp',
            user_id: this.userId,
          }
        )
        expect(body.version).to.equal(this.version)
      })

      it('refuses another version', async function () {
        await expectVersionMismatch(
          DocUpdaterClient.setDocIfVersion(this.projectId, this.docId, {
            lines: ['one', '2', 'three'],
            version: this.version - 1,
            source: 'mcp',
            user_id: this.userId,
          }),
          this.version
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

    it('refuses the version read before the update', async function () {
      await expectVersionMismatch(
        DocUpdaterClient.setDocIfVersion(this.projectId, this.docId, {
          lines: ['one', '2', 'three'],
          version: this.version,
          source: 'mcp',
          user_id: this.userId,
        }),
        this.version + 1
      )
      const doc = await DocUpdaterClient.getDoc(this.projectId, this.docId)
      expect(doc.lines).to.deep.equal(['one', 'one and a half', 'two', 'three'])
    })

    it('sets the lines at the version after the update', async function () {
      const body = await DocUpdaterClient.setDocIfVersion(
        this.projectId,
        this.docId,
        {
          lines: ['one', '1.5', 'two', 'three'],
          version: this.version + 1,
          source: 'mcp',
          user_id: this.userId,
        }
      )
      expect(body.version).to.equal(this.version + 2)
      const doc = await DocUpdaterClient.getDoc(this.projectId, this.docId)
      expect(doc.lines).to.deep.equal(['one', '1.5', 'two', 'three'])
      expect(doc.version).to.equal(this.version + 2)
    })
  })
})
