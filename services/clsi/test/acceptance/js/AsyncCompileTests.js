import Client from './helpers/Client.js'
import ClsiApp from './helpers/ClsiApp.js'
import Settings from '@overleaf/settings'
import { fetchJson } from '@overleaf/fetch-utils'
import { expect } from 'chai'
import { setTimeout } from 'node:timers/promises'

function randomBuildId() {
  const random = Math.random().toString(16).slice(2).padEnd(16, '0')
  return `${Date.now().toString(16)}-${random}`
}

function waitForCompile(projectId, buildId, timeoutMs, userId) {
  const user = userId ? `/user/${userId}` : ''
  return fetchJson(
    `${Settings.apis.clsi.url}/project/${projectId}${user}/build/${buildId}/wait-for-compile?timeoutMs=${timeoutMs}`
  )
}

function compileForUser(projectId, userId, data) {
  return fetchJson(
    `${Settings.apis.clsi.url}/project/${projectId}/user/${userId}/compile`,
    { method: 'POST', json: { compile: data } }
  )
}

// A compile from history of a project at version 0, with its files inline:
// only a compile from history compiles asynchronously.
function fromHistory(content, options) {
  return {
    options: { historyId: '1', ...options },
    baseHistoryVersion: 0,
    rawSnapshot: { files: { 'main.tex': { content } } },
    rawChangeOperations: [],
    globalBlobs: [],
  }
}

const HELLO = `\
\\documentclass{article}
\\begin{document}
Hello world
\\end{document}\
`

const LOOP = `\
\\documentclass{article}
\\begin{document}
\\def\\x{Hello!\\par\\x}
\\x
\\end{document}\
`

describe('Async compile', function () {
  before(async function () {
    await ClsiApp.ensureRunning()
    this.project_id = Client.randomId()
    this.buildId = randomBuildId()
    this.asyncContext = { analyticsId: 'a1', isAutoCompile: true }
    const request = (buildId, options) =>
      fromHistory(HELLO, {
        async: true,
        buildId,
        asyncContext: this.asyncContext,
        ...options,
      })

    this.pending = await Client.compile(this.project_id, request(this.buildId))
    this.joined = await Client.compile(
      this.project_id,
      request(randomBuildId())
    )
    try {
      await Client.compile(
        this.project_id,
        request(randomBuildId(), { draft: true })
      )
    } catch (error) {
      this.draftCompileError = error
    }
    this.answer = await waitForCompile(this.project_id, this.buildId, 60_000)
    this.secondAnswer = await waitForCompile(this.project_id, this.buildId, 10)
  })

  it('should answer with the pending build', function () {
    expect(this.pending.compile.status).to.equal('pending')
    expect(this.pending.compile.buildId).to.equal(this.buildId)
    // syncing, waiting, running
    expect(this.pending.compile.stateVersion).to.equal(2)
  })

  it('should answer a compile of the same version with the running build', function () {
    expect(this.joined.compile.status).to.equal('pending')
    expect(this.joined.compile.buildId).to.equal(this.buildId)
  })

  it('should turn away a compile with other options while the build runs', function () {
    expect(this.draftCompileError.response.status).to.equal(423)
    const { compile } = JSON.parse(this.draftCompileError.body)
    expect(compile.status).to.equal('compile-in-progress')
    expect(compile).not.to.have.property('buildId')
  })

  it('should hand over the answer of the build', function () {
    expect(this.answer.status).to.equal('success')
    const pdf = this.answer.outputFiles.find(file => file.path === 'output.pdf')
    expect(pdf.build).to.equal(this.buildId)
  })

  it('should mark only the first answer of the build as the first', function () {
    expect(this.answer.first).to.equal(true)
    expect(this.secondAnswer.status).to.equal('success')
    expect(this.secondAnswer.first).to.equal(false)
  })

  it('should hand back the context of the compile with its answer', function () {
    expect(this.answer.asyncContext).to.deep.equal(this.asyncContext)
  })

  it('should not serve the answer of the build or its marker', async function () {
    // the answer holds the analytics ids of the session and of the owner
    const pdf = this.answer.outputFiles.find(file => file.path === 'output.pdf')
    expect((await fetch(pdf.url)).status, 'output.pdf').to.equal(200)
    for (const name of ['overleaf.async.json', 'overleaf.async.first']) {
      const response = await fetch(pdf.url.replace(/output\.pdf$/, name))
      expect(response.status, name).to.equal(404)
    }
  })

  it('should leave the answer of the build and its marker out of output.zip', async function () {
    const response = await fetch(
      `${Settings.apis.clsi.url}/project/${this.project_id}/build/${this.buildId}/output/output.zip`
    )
    expect(response.status).to.equal(200)
    // a zip names its files in plain text
    const zip = Buffer.from(await response.arrayBuffer()).toString('latin1')
    expect(zip).to.include('output.log')
    expect(zip).not.to.include('overleaf.async')
  })

  it('should answer a build that is stopped as terminated', async function () {
    const projectId = Client.randomId()
    const buildId = randomBuildId()
    await Client.compile(
      projectId,
      fromHistory(LOOP, { async: true, buildId, timeout: 100 })
    )
    // let the compile start before stopping it
    await setTimeout(1000)
    await Client.stopCompile(projectId)
    const answer = await waitForCompile(projectId, buildId, 60_000)
    expect(answer.status).to.equal('terminated')
  })

  it('should answer that a build it does not know expired', async function () {
    const answer = await waitForCompile(this.project_id, randomBuildId(), 10)
    expect(answer.status).to.equal('expired')
  })

  it('should hand over the answer of a build of a user', async function () {
    const projectId = Client.randomId()
    const userId = '60a8c1d1e5e0a10123456780'
    const buildId = randomBuildId()
    const pending = await compileForUser(
      projectId,
      userId,
      fromHistory(HELLO, { async: true, buildId })
    )
    expect(pending.compile.status).to.equal('pending')
    const answer = await waitForCompile(projectId, buildId, 60_000, userId)
    expect(answer.status).to.equal('success')
    const pdf = answer.outputFiles.find(file => file.path === 'output.pdf')
    expect(pdf.url).to.include(`/project/${projectId}/user/${userId}/build/`)
  })

  describe('with an initial wait', function () {
    beforeEach(function () {
      this.initialWaitMs = Settings.asyncCompileInitialWaitMs
      Settings.asyncCompileInitialWaitMs = 60_000
    })

    afterEach(function () {
      Settings.asyncCompileInitialWaitMs = this.initialWaitMs
    })

    it('should answer with a build that is done by then', async function () {
      const projectId = Client.randomId()
      const buildId = randomBuildId()
      const { compile } = await Client.compile(
        projectId,
        fromHistory(HELLO, { async: true, buildId })
      )
      expect(compile.status).to.equal('success')
      expect(compile.buildId).to.equal(buildId)
      expect(compile.first).to.equal(true)
      const pdf = compile.outputFiles.find(file => file.path === 'output.pdf')
      expect(pdf.build).to.equal(buildId)
      // the compile had the first answer of the build
      const answer = await waitForCompile(projectId, buildId, 10)
      expect(answer.status).to.equal('success')
      expect(answer.first).to.equal(false)
    })

    it('should answer with the pending build when it is not done by then', async function () {
      Settings.asyncCompileInitialWaitMs = 100
      const projectId = Client.randomId()
      const buildId = randomBuildId()
      const { compile } = await Client.compile(
        projectId,
        fromHistory(LOOP, { async: true, buildId, timeout: 100 })
      )
      expect(compile.status).to.equal('pending')
      expect(compile.buildId).to.equal(buildId)
      await Client.stopCompile(projectId)
      const answer = await waitForCompile(projectId, buildId, 60_000)
      expect(answer.status).to.equal('terminated')
    })

    it('should preserve the originating analytics context for a joined build', async function () {
      Settings.asyncCompileInitialWaitMs = 100
      const projectId = Client.randomId()
      const buildId = randomBuildId()
      const asyncContext = {
        analyticsId: 'originating-analytics-id',
        isAutoCompile: true,
      }
      const { compile } = await Client.compile(
        projectId,
        fromHistory(LOOP, {
          async: true,
          buildId,
          timeout: 100,
          asyncContext,
        })
      )
      expect(compile.status).to.equal('pending')

      Settings.asyncCompileInitialWaitMs = 60_000
      const joined = Client.compile(
        projectId,
        fromHistory(LOOP, {
          async: true,
          buildId: randomBuildId(),
          timeout: 100,
          asyncContext: {
            analyticsId: 'joining-analytics-id',
            isAutoCompile: false,
          },
        })
      )
      await setTimeout(1000)
      await Client.stopCompile(projectId)

      const { compile: answer } = await joined
      expect(answer.status).to.equal('terminated')
      expect(answer.asyncContext).to.deep.equal(asyncContext)
    })
  })

  it('should clear the cache once the background run has ended', async function () {
    const projectId = Client.randomId()
    const buildId = randomBuildId()
    await Client.compile(
      projectId,
      fromHistory(LOOP, { async: true, buildId, timeout: 100 })
    )
    // let the compile start before clearing the cache
    await setTimeout(1000)
    await Client.clearCache(projectId)
    // the run released its lock: a new compile takes it right away
    const next = await Client.compile(projectId, {
      resources: [
        {
          path: 'main.tex',
          content: `\\documentclass{article}
\\begin{document}
Hello world
\\end{document}`,
        },
      ],
    })
    expect(next.compile.status).to.equal('success')
  })

  describe('when stopped while it waits to run', function () {
    before(async function () {
      this.limits = {
        compileConcurrencyLimit: Settings.compileConcurrencyLimit,
        compileOverloadLimit: Settings.compileOverloadLimit,
      }
      Settings.compileConcurrencyLimit = 1
      Settings.compileOverloadLimit = 2

      // a stop right as a compile starts can miss its container: let the
      // running compile time out instead
      this.runningProjectId = Client.randomId()
      this.runningBuildId = randomBuildId()
      await Client.compile(
        this.runningProjectId,
        fromHistory(LOOP, {
          async: true,
          buildId: this.runningBuildId,
          timeout: 5,
        })
      )
      this.projectId = Client.randomId()
      this.buildId = randomBuildId()
      await Client.compile(
        this.projectId,
        fromHistory(HELLO, { async: true, buildId: this.buildId })
      )
      await Client.stopCompile(this.projectId)
      this.answer = await waitForCompile(this.projectId, this.buildId, 60_000)
    })

    after(async function () {
      await waitForCompile(this.runningProjectId, this.runningBuildId, 60_000)
      Object.assign(Settings, this.limits)
    })

    it('should answer that the build was stopped', function () {
      expect(this.answer.status).to.equal('terminated')
    })
  })

  describe('under high load', function () {
    before(async function () {
      this.limits = {
        compileConcurrencyLimit: Settings.compileConcurrencyLimit,
        compileOverloadLimit: Settings.compileOverloadLimit,
      }
      // one compile runs, one more waits to run
      Settings.compileConcurrencyLimit = 1
      Settings.compileOverloadLimit = 2

      this.runningProjectId = Client.randomId()
      await Client.compile(
        this.runningProjectId,
        fromHistory(LOOP, {
          async: true,
          buildId: randomBuildId(),
          timeout: 100,
        })
      )

      this.projectId = Client.randomId()
      this.buildId = randomBuildId()
      this.pending = await Client.compile(
        this.projectId,
        fromHistory(HELLO, { async: true, buildId: this.buildId })
      )
      this.stillWaiting = await waitForCompile(
        this.projectId,
        this.buildId,
        100
      )
      this.joined = await Client.compile(
        this.projectId,
        fromHistory(HELLO, { async: true, buildId: randomBuildId() })
      )
      try {
        await Client.compile(
          Client.randomId(),
          fromHistory(HELLO, { async: true, buildId: randomBuildId() })
        )
      } catch (error) {
        this.overloaded = error
      }

      // room for one more: a sync compile waits to run too
      Settings.compileOverloadLimit = 3
      let syncDone = false
      const sync = Client.compile(Client.randomId(), {
        resources: [{ path: 'main.tex', content: HELLO }],
      }).finally(() => (syncDone = true))
      await setTimeout(1000)
      this.syncWaited = !syncDone

      await Client.stopCompile(this.runningProjectId)
      this.answer = await waitForCompile(this.projectId, this.buildId, 60_000)
      this.sync = await sync
    })

    after(function () {
      Object.assign(Settings, this.limits)
    })

    it('should sync and answer pending', function () {
      expect(this.pending.compile).to.include({
        status: 'pending',
        buildId: this.buildId,
      })
      // syncing, waiting
      expect(this.pending.compile.stateVersion).to.equal(1)
    })

    it('should answer pending to a wait while the build waits', function () {
      expect(this.stillWaiting).to.include({ status: 'pending' })
    })

    it('should answer a compile of the same version with the waiting build', function () {
      expect(this.joined.compile).to.include({
        status: 'pending',
        buildId: this.buildId,
      })
    })

    it('should let a sync compile wait to run too', function () {
      expect(this.syncWaited).to.equal(true)
      expect(this.sync.compile.status).to.equal('success')
    })

    it('should turn away an async compile when overloaded', function () {
      expect(this.overloaded.response.status).to.equal(503)
    })

    it('should compile the build once it ran', function () {
      expect(this.answer.status).to.equal('success')
    })
  })
})
