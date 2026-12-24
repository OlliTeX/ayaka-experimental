const { expect } = require('chai')
const { setTimeout } = require('node:timers/promises')
const Queue = require('bull')
const Settings = require('@overleaf/settings')
const rclientQueues = require('@overleaf/redis-wrapper').createClient(
  Settings.redis.queues
)

const MockWebApi = require('./helpers/MockWebApi')
const DocUpdaterClient = require('./helpers/DocUpdaterClient')
const DocUpdaterApp = require('./helpers/DocUpdaterApp')

const POLL_INTERVAL_MS = 100
const POLL_ATTEMPTS = 30

function dirtyKey(projectId) {
  return `projectReferencesDirty:{${projectId}}`
}

async function waitForJob(queue, projectId) {
  for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt++) {
    const job = await queue.getJob(projectId)
    if (job != null) {
      return job
    }
    await setTimeout(POLL_INTERVAL_MS)
  }
  return null
}

describe('Queueing a project references index', function () {
  before(async function () {
    this.queue = new Queue('project-references', {
      redis: Settings.redis.queues,
    })
    await DocUpdaterApp.ensureRunning()
  })

  after(async function () {
    await this.queue.close()
  })

  beforeEach(function () {
    this.project_id = DocUpdaterClient.randomId()
    this.doc_id = DocUpdaterClient.randomId()
    this.version = 42
    this.update = {
      doc: this.doc_id,
      op: [{ i: 'one and a half\n', p: 4 }],
      v: this.version,
    }
    this.historyOTUpdate = {
      doc: this.doc_id,
      op: [{ textOperation: [4, 'one and a half\n', 9] }],
      v: this.version,
      meta: { source: 'random-publicId' },
    }
    this.lines = ['one', 'two', 'three']
  })

  afterEach(async function () {
    const job = await this.queue.getJob(this.project_id)
    await job?.remove()
    await rclientQueues.del(dirtyKey(this.project_id))
  })

  describe('when a bib doc is updated', function () {
    beforeEach(async function () {
      MockWebApi.insertDoc(this.project_id, this.doc_id, {
        lines: this.lines,
        version: this.version,
        pathname: '/references.bib',
      })
      await DocUpdaterClient.sendUpdate(
        this.project_id,
        this.doc_id,
        this.update
      )
      this.job = await waitForJob(this.queue, this.project_id)
    })

    it('should add a job for the project', function () {
      expect(this.job).to.exist
      expect(this.job.data).to.deep.equal({
        projectId: this.project_id,
        trigger: 'edit',
      })
    })

    it('should mark the project as dirty', async function () {
      const marker = await rclientQueues.get(dirtyKey(this.project_id))
      expect(marker).to.equal('1')
    })
  })

  describe('when a bib doc is updated (history-ot)', function () {
    beforeEach(async function () {
      MockWebApi.insertDoc(this.project_id, this.doc_id, {
        lines: this.lines,
        version: this.version,
        pathname: '/references.bib',
        otMigrationStage: 1,
      })
      await DocUpdaterClient.sendUpdate(
        this.project_id,
        this.doc_id,
        this.historyOTUpdate
      )
      this.job = await waitForJob(this.queue, this.project_id)
    })

    it('should add a job for the project', function () {
      expect(this.job).to.exist
      expect(this.job.data).to.deep.equal({
        projectId: this.project_id,
        trigger: 'edit',
      })
    })
  })

  describe('when a doc that is not a bib file is updated', function () {
    beforeEach(async function () {
      MockWebApi.insertDoc(this.project_id, this.doc_id, {
        lines: this.lines,
        version: this.version,
        pathname: '/main.tex',
      })
      await DocUpdaterClient.sendUpdate(
        this.project_id,
        this.doc_id,
        this.update
      )
      await DocUpdaterClient.waitForPendingUpdates(this.project_id, this.doc_id)
      await setTimeout(POLL_INTERVAL_MS)
    })

    it('should not add a job for the project', async function () {
      const job = await this.queue.getJob(this.project_id)
      expect(job).to.be.null
    })

    it('should not mark the project as dirty', async function () {
      const marker = await rclientQueues.get(dirtyKey(this.project_id))
      expect(marker).to.be.null
    })
  })
})
