import sinon from 'sinon'
import { strict as esmock } from 'esmock'
import tk from 'timekeeper'

const MODULE_PATH = '../../../../app/js/ErrorRecorder.js'

describe('ErrorRecorder', function () {
  beforeEach(async function () {
    this.now = new Date()
    tk.freeze(this.now)
    this.db = {
      projectHistoryFailures: {
        deleteOne: sinon.stub().resolves(),
        findOneAndUpdate: sinon
          .stub()
          .resolves({ value: { failure: 'record' } }),
      },
    }
    this.mongodb = { db: this.db }
    this.metrics = { gauge: sinon.stub() }
    this.ErrorRecorder = await esmock(MODULE_PATH, {
      '../../../../app/js/mongodb.js': this.mongodb,
      '@overleaf/metrics': this.metrics,
    })

    this.project_id = 'project-id-123'
    this.queueSize = 445
  })

  afterEach(function () {
    tk.reset()
  })

  describe('record', function () {
    beforeEach(async function () {
      this.error = new Error('something bad')
      await this.ErrorRecorder.promises.record(
        this.project_id,
        this.queueSize,
        this.error
      )
    })

    it('should record the error to mongo', function () {
      this.db.projectHistoryFailures.findOneAndUpdate
        .calledWithMatch(
          {
            project_id: this.project_id,
          },
          {
            $set: {
              queueSize: this.queueSize,
              error: this.error.toString(),
              stack: this.error.stack,
              ts: this.now,
            },
            $inc: {
              attempts: 1,
            },
            $push: {
              history: {
                $each: [
                  {
                    queueSize: this.queueSize,
                    error: this.error.toString(),
                    stack: this.error.stack,
                    ts: this.now,
                  },
                ],
                $position: 0,
                $slice: 10,
              },
            },
          },
          {
            upsert: true,
          }
        )
        .should.equal(true)
    })
  })

  describe('normalizing the recorded error', function () {
    async function recordAndReturn(ErrorRecorder, db, projectId, storedError) {
      db.projectHistoryFailures.findOneAndUpdate.resolves({
        value: { project_id: projectId, error: storedError },
      })
      return await ErrorRecorder.promises.record(
        projectId,
        1,
        new Error('ignored')
      )
    }

    it('strips the url from a fetch error', async function () {
      const failure = await recordAndReturn(
        this.ErrorRecorder,
        this.db,
        this.project_id,
        'FetchError: request to http://history-v1-svc-prod.default:3100/api/projects/abc/latest/history failed, reason: connect timeout'
      )
      failure.error.should.equal('FetchError: connect timeout')
    })

    it('strips the url from a fetch error with a query string', async function () {
      const failure = await recordAndReturn(
        this.ErrorRecorder,
        this.db,
        this.project_id,
        'FetchError: request to http://history-v1-svc-prod.default:3100/api/projects/abc/legacy_changes?end_version=48 failed, reason: socket hang up'
      )
      failure.error.should.equal('FetchError: socket hang up')
    })

    it('strips a trailing peer address from the reason', async function () {
      const failure = await recordAndReturn(
        this.ErrorRecorder,
        this.db,
        this.project_id,
        'FetchError: request to http://history-v1-svc-prod.default:3100/api/projects/abc/latest/history failed, reason: connect ECONNREFUSED 10.0.0.1:3100'
      )
      failure.error.should.equal('FetchError: connect ECONNREFUSED')
    })

    it('still rewrites OError', async function () {
      const failure = await recordAndReturn(
        this.ErrorRecorder,
        this.db,
        this.project_id,
        'OError: Timeout'
      )
      failure.error.should.equal('Error: Timeout')
    })

    it('leaves other errors alone', async function () {
      const failure = await recordAndReturn(
        this.ErrorRecorder,
        this.db,
        this.project_id,
        'UnprocessableError: unknown operation: 0'
      )
      failure.error.should.equal('UnprocessableError: unknown operation: 0')
    })
  })

  describe('clearError', function () {
    beforeEach(async function () {
      this.result = await this.ErrorRecorder.promises.clearError(
        this.project_id
      )
    })

    it('should remove any error from mongo', function () {
      this.db.projectHistoryFailures.deleteOne
        .calledWithMatch({ project_id: this.project_id })
        .should.equal(true)
    })
  })
})
