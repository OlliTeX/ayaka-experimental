import { vi, describe, beforeEach, it, expect } from 'vitest'
import sinon from 'sinon'
import Errors from '../../../app/js/Errors.js'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
const modulePath = path.join(
  import.meta.dirname,
  '../../../app/js/CompileController'
)

describe('CompileController', () => {
  beforeEach(async ctx => {
    ctx.buildId = 'build-id-123'

    vi.doMock('../../../app/js/CompileManager', () => ({
      default: (ctx.CompileManager = {}),
    }))

    vi.doMock('../../../app/js/RequestParser', () => ({
      default: (ctx.RequestParser = {}),
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: (ctx.Settings = {
        apis: {
          clsi: {
            url: 'http://clsi.example.com',
            outputUrlPrefix: '/zone/b',
            instanceType: 'c4d',
            zone: 'b',
            isSpotInstance: true,
            downloadHost: 'http://localhost:3013',
            clsiServerId: 'clsi-server-id-1',
          },
        },
      }),
    }))

    vi.doMock('@overleaf/metrics', () => ({
      default: (ctx.Metrics = {
        histogram: sinon.stub(),
        inc: sinon.stub(),
        Timer: sinon.stub().returns((ctx.timer = { done: sinon.stub() })),
      }),
    }))

    ctx.removeCompile = sinon.stub().resolves(true)
    vi.doMock('../../../app/js/DiskCleanup', () => ({
      removeCompile: ctx.removeCompile,
    }))

    vi.doMock('../../../app/js/Errors', () => ({
      default: (ctx.Errors = Errors),
    }))

    ctx.CompileController = (await import(modulePath)).default
    ctx.CompileState = await import('../../../app/js/CompileState.js')
    ctx.Settings.externalUrl = 'http://www.example.com'
    ctx.req = {}
    ctx.res = {}
    ctx.next = sinon.stub()
  })

  describe('compile', () => {
    beforeEach(ctx => {
      ctx.req.body = {
        compile: {},
      }
      ctx.req.params = { project_id: (ctx.project_id = 'project-id-123') }
      ctx.req.get = sinon.stub()
      ctx.request = {
        compile: 'mock-parsed-request',
      }
      ctx.request_with_project_id = {
        compile: ctx.request.compile,
        project_id: ctx.project_id,
      }
      ctx.output_files = [
        {
          url: 'http://localhost:3013/project/project-id-123/build/1234-5678/output/output.pdf',
          path: 'output.pdf',
          type: 'pdf',
          size: 1337,
          build: '1234-5678',
        },
      ]
      ctx.RequestParser.parse = sinon.stub().callsArgWith(1, null, ctx.request)
      ctx.stats = { foo: 1 }
      ctx.timings = { bar: 2 }
      ctx.res.status = sinon.stub().returnsThis()
      ctx.res.send = sinon.stub()
      ctx.res.once = sinon.stub()
      ctx.res.end = sinon.stub()

      ctx.compileWith = (error, result) => {
        ctx.CompileManager.doCompileWithLock = sinon
          .stub()
          .callsFake((_req, stats, timings, _signal, cb) => {
            Object.assign(stats, ctx.stats)
            Object.assign(timings, ctx.timings)
            cb(error, result)
          })
        ctx.CompileController.compile(ctx.req, ctx.res)
      }
      ctx.expectedResponse = fields => ({
        compile: {
          status: 'success',
          error: null,
          stats: ctx.stats,
          timings: ctx.timings,
          buildId: ctx.buildId,
          outputUrlPrefix: '/zone/b',
          outputFiles: ctx.output_files,
          clsiCacheShard: undefined,
          baseHistoryVersion: undefined,
          first: undefined,
          asyncContext: undefined,
          instanceType: 'c4d',
          zone: 'b',
          isSpotInstance: true,
          stateVersion: undefined,
          ...fields,
        },
      })
    })

    it('should return the originating analytics context', ctx => {
      const asyncContext = {
        analyticsId: 'originating-analytics-id',
        isAutoCompile: true,
      }
      ctx.compileWith(null, {
        status: 'success',
        outputFiles: ctx.output_files,
        buildId: ctx.buildId,
        first: true,
        asyncContext,
      })

      ctx.res.send.should.have.been.calledWith(
        ctx.expectedResponse({ first: true, asyncContext })
      )
    })

    it('should mark the compile of the user as accessed', ctx => {
      ctx.req.params.user_id = '60a8c1d1e5e0a10123456780'
      ctx.compileWith(null, {
        status: 'success',
        outputFiles: ctx.output_files,
        buildId: ctx.buildId,
      })
      expect(
        ctx.CompileState.getLastUse(
          `${ctx.project_id}-60a8c1d1e5e0a10123456780`
        )
      ).to.be.above(0)
    })

    it('should stop a compile waiting for a build once the caller left', ctx => {
      ctx.compileWith(null, { status: 'success', outputFiles: [] })
      const signal = ctx.CompileManager.doCompileWithLock.firstCall.args[3]
      expect(signal.aborted).to.equal(false)
      ctx.res.once.withArgs('close').yield()
      expect(signal.aborted).to.equal(true)
    })

    describe('with a persisted clsi server id that matches this instance', () => {
      beforeEach(ctx => {
        ctx.req.get
          .withArgs('X-Persisted-CLSI-Server-Id')
          .returns('clsi-server-id-1')
        ctx.compileWith(null, {
          status: 'success',
          outputFiles: ctx.output_files,
          buildId: ctx.buildId,
        })
      })

      it('should run the compile', ctx => {
        ctx.CompileManager.doCompileWithLock.called.should.equal(true)
      })

      it('should not reject the request', ctx => {
        ctx.res.status.calledWith(421).should.equal(false)
      })
    })

    describe('with a persisted clsi server id for a different instance', () => {
      beforeEach(ctx => {
        ctx.req.get
          .withArgs('X-Persisted-CLSI-Server-Id')
          .returns('clsi-server-id-2')
        ctx.compileWith(null, {
          status: 'success',
          outputFiles: ctx.output_files,
          buildId: ctx.buildId,
        })
      })

      it('should reject with a 421 and an empty body', ctx => {
        ctx.res.status.calledWith(421).should.equal(true)
        ctx.res.end.called.should.equal(true)
        ctx.res.send.called.should.equal(false)
      })

      it('should not run the compile', ctx => {
        ctx.CompileManager.doCompileWithLock.called.should.equal(false)
      })

      it('should count the misdirected request', ctx => {
        ctx.Metrics.inc.should.have.been.calledWith(
          'compile-request-misdirected'
        )
      })
    })

    describe('successfully', () => {
      beforeEach(ctx => {
        ctx.compileWith(null, {
          status: 'success',
          outputFiles: ctx.output_files,
          buildId: ctx.buildId,
          clsiCacheShard: 'shard-1',
        })
      })

      it('should parse the request', ctx => {
        ctx.RequestParser.parse.calledWith(ctx.req.body).should.equal(true)
      })

      it('should run the compile for the specified project', ctx => {
        ctx.CompileManager.doCompileWithLock
          .calledWith(ctx.request_with_project_id)
          .should.equal(true)
      })

      it('should mark the project as accessed', ctx => {
        expect(ctx.CompileState.getLastUse(ctx.project_id)).to.be.above(0)
      })

      it('should return the JSON response', ctx => {
        ctx.res.status.should.have.been.calledWith(200)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({ clsiCacheShard: 'shard-1' })
        )
      })

      it('should time the request as sync', ctx => {
        ctx.timer.done.should.have.been.calledWith({ async: 'false' })
      })
    })

    describe('when the compile joined an async build', () => {
      beforeEach(ctx => {
        ctx.compileWith(null, {
          status: 'success',
          outputFiles: ctx.output_files,
          buildId: ctx.buildId,
          first: false,
        })
      })

      it('should say whether it had the answer of the build first', ctx => {
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({ first: false })
        )
      })
    })

    describe('without a outputUrlPrefix', () => {
      beforeEach(ctx => {
        ctx.Settings.apis.clsi.outputUrlPrefix = ''
        ctx.compileWith(null, {
          status: 'success',
          outputFiles: ctx.output_files,
          buildId: ctx.buildId,
        })
      })

      it('should return the JSON response with empty outputUrlPrefix', ctx => {
        ctx.res.status.should.have.been.calledWith(200)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({ outputUrlPrefix: '' })
        )
      })
    })

    describe('when the compile is still running', () => {
      beforeEach(ctx => {
        ctx.request.async = true
        ctx.compileWith(null, {
          status: 'pending',
          buildId: ctx.buildId,
          stateVersion: 0,
        })
      })

      it('should time the request as async', ctx => {
        ctx.timer.done.should.have.been.calledWith({ async: 'true' })
      })

      it('should answer with the build to wait for', ctx => {
        ctx.res.status.should.have.been.calledWith(200)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({
            status: 'pending',
            outputFiles: [],
            stateVersion: 0,
          })
        )
      })
    })

    describe('when clsi was unavailable for the compile', () => {
      beforeEach(ctx => {
        ctx.compileWith(null, {
          status: 'unavailable',
          outputFiles: [],
          buildId: ctx.buildId,
        })
      })

      it('should answer with a 503', ctx => {
        ctx.res.status.should.have.been.calledWith(503)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({ status: 'unavailable', outputFiles: [] })
        )
      })
    })

    describe('when the compile failed in clsi', () => {
      beforeEach(ctx => {
        ctx.compileWith(null, {
          status: 'error',
          error: 'oops',
          outputFiles: [],
          buildId: ctx.buildId,
        })
      })

      it('should answer with a 500', ctx => {
        ctx.res.status.should.have.been.calledWith(500)
      })
    })

    describe('when the compile timed out', () => {
      beforeEach(ctx => {
        ctx.compileWith(null, {
          status: 'timedout',
          error: 'container timed out',
          outputFiles: [],
          buildId: ctx.buildId,
        })
      })

      it('should answer with the error of the compile', ctx => {
        ctx.res.status.should.have.been.calledWith(200)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({
            status: 'timedout',
            error: 'container timed out',
            outputFiles: [],
          })
        )
      })
    })

    describe('when another compile of the project is running', () => {
      beforeEach(ctx => {
        ctx.compileWith(new Errors.AlreadyCompilingError('compile in progress'))
      })

      it('should answer that a compile is in progress', ctx => {
        ctx.res.status.should.have.been.calledWith(423)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({
            status: 'compile-in-progress',
            error: 'compile in progress',
            buildId: undefined,
            outputFiles: [],
          })
        )
      })
    })

    describe('with an error', () => {
      beforeEach(ctx => {
        ctx.compileWith(new Error((ctx.message = 'error message')))
      })

      it('should return the JSON response with the error', ctx => {
        ctx.res.status.should.have.been.calledWith(500)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({
            status: 'error',
            error: ctx.message,
            buildId: undefined,
            outputFiles: [],
          })
        )
      })
    })

    describe('with too many compile requests error', () => {
      beforeEach(ctx => {
        ctx.compileWith(
          new Errors.TooManyCompileRequestsError(
            'too many concurrent compile requests'
          )
        )
      })

      it('should return the JSON response with the error', ctx => {
        ctx.res.status.should.have.been.calledWith(503)
        ctx.res.send.should.have.been.calledWith(
          ctx.expectedResponse({
            status: 'unavailable',
            error: 'too many concurrent compile requests',
            buildId: undefined,
            outputFiles: [],
          })
        )
      })
    })
  })

  describe('waitForCompile', () => {
    beforeEach(ctx => {
      ctx.req.params = {
        project_id: (ctx.project_id = '6ae51c0b33ea0eb840570169'),
        user_id: (ctx.user_id = '6ae51be2a22888032945e640'),
        build_id: (ctx.build_id = '18fbe9e7564-30dcb2f71250c690'),
      }
      ctx.req.query = {
        timeoutMs: '15000',
        compileGroup: 'standard',
        compileBackendClass: 'n2d',
        clsiserverid: 'clsi-1',
      }
      ctx.res.json = sinon.stub()
      ctx.res.once = sinon.stub()
      ctx.CompileManager.waitForCompile = sinon
        .stub()
        .yields(null, { status: 'success', outputFiles: [] })
      ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
    })

    it('should wait for the build', ctx => {
      ctx.CompileManager.waitForCompile.should.have.been.calledWith(
        ctx.project_id,
        ctx.user_id,
        ctx.build_id
      )
    })

    it('should wait for the build as long as asked', async ctx => {
      ctx.req.query.timeoutMs = '10'
      ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      const signal = ctx.CompileManager.waitForCompile.lastCall.args[3]
      expect(signal.aborted).to.equal(false)
      await setTimeout(50)
      expect(signal.reason).to.have.property('name', 'TimeoutError')
    })

    it('should pass on the state of the build that the caller saw', ctx => {
      ctx.req.query.stateVersion = '2'
      ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.CompileManager.waitForCompile.lastCall.args[4]).to.equal(2)
    })

    it('should wait for a caller that sends no state', ctx => {
      expect(ctx.CompileManager.waitForCompile.firstCall.args[4]).to.equal(
        undefined
      )
    })

    it('should stop waiting once the caller left', ctx => {
      const signal = ctx.CompileManager.waitForCompile.firstCall.args[3]
      expect(signal.aborted).to.equal(false)
      ctx.res.once.withArgs('close').yield()
      expect(signal.aborted).to.equal(true)
    })

    it('should not answer a caller that left', ctx => {
      ctx.res.once = sinon.stub()
      ctx.CompileManager.waitForCompile = sinon.stub()
      ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      ctx.res.once.withArgs('close').yield()
      ctx.CompileManager.waitForCompile.yield(new Error('aborted'))
      expect(ctx.next).not.to.have.been.called
    })

    it('should answer with the answer of the build', ctx => {
      ctx.res.json.should.have.been.calledWith({
        status: 'success',
        outputFiles: [],
      })
    })
  })

  describe('syncFromCode', () => {
    beforeEach(ctx => {
      ctx.file = 'main.tex'
      ctx.line = 42
      ctx.column = 5
      ctx.project_id = 'mock-project-id'
      ctx.req.params = {
        project_id: ctx.project_id,
        user_id: (ctx.user_id = '60a8c1d1e5e0a10123456780'),
      }
      ctx.req.query = {
        file: ctx.file,
        line: ctx.line.toString(),
        column: ctx.column.toString(),
      }
      ctx.res.json = sinon.stub()

      ctx.CompileManager.syncFromCode = sinon
        .stub()
        .yields(null, (ctx.pdfPositions = ['mock-positions']), true)
      ctx.CompileController.syncFromCode(ctx.req, ctx.res, ctx.next)
    })

    it('should find the corresponding location in the PDF', ctx => {
      ctx.CompileManager.syncFromCode
        .calledWith(ctx.project_id, ctx.user_id, ctx.file, ctx.line, ctx.column)
        .should.equal(true)
    })

    it('should leave the use of the compile to the sync', ctx => {
      expect(
        ctx.CompileState.getLastUse(`${ctx.project_id}-${ctx.user_id}`)
      ).to.equal(0)
    })

    it('should return the positions', ctx => {
      ctx.res.json
        .calledWith({
          pdf: ctx.pdfPositions,
          downloadedFromCache: true,
        })
        .should.equal(true)
    })
  })

  describe('syncFromPdf', () => {
    beforeEach(ctx => {
      ctx.page = 5
      ctx.h = 100.23
      ctx.v = 45.67
      ctx.project_id = 'mock-project-id'
      ctx.req.params = {
        project_id: ctx.project_id,
        user_id: (ctx.user_id = '60a8c1d1e5e0a10123456780'),
      }
      ctx.req.query = {
        page: ctx.page.toString(),
        h: ctx.h.toString(),
        v: ctx.v.toString(),
      }
      ctx.res.json = sinon.stub()

      ctx.CompileManager.syncFromPdf = sinon
        .stub()
        .yields(null, (ctx.codePositions = ['mock-positions']), true)
      ctx.CompileController.syncFromPdf(ctx.req, ctx.res, ctx.next)
    })

    it('should find the corresponding location in the code', ctx => {
      ctx.CompileManager.syncFromPdf
        .calledWith(ctx.project_id, ctx.user_id, ctx.page, ctx.h, ctx.v)
        .should.equal(true)
    })

    it('should leave the use of the compile to the sync', ctx => {
      expect(
        ctx.CompileState.getLastUse(`${ctx.project_id}-${ctx.user_id}`)
      ).to.equal(0)
    })

    it('should return the positions', ctx => {
      ctx.res.json
        .calledWith({
          code: ctx.codePositions,
          downloadedFromCache: true,
        })
        .should.equal(true)
    })
  })

  describe('wordcount', () => {
    beforeEach(ctx => {
      ctx.file = 'main.tex'
      ctx.project_id = 'mock-project-id'
      ctx.req.params = {
        project_id: ctx.project_id,
        user_id: (ctx.user_id = '60a8c1d1e5e0a10123456780'),
      }
      ctx.req.query = {
        file: ctx.file,
        image: (ctx.image = 'example.com/image'),
      }
      ctx.res.json = sinon.stub()

      ctx.CompileManager.wordcount = sinon
        .stub()
        .callsArgWith(5, null, (ctx.texcount = ['mock-texcount']))
    })

    it('should return the word count of a file', ctx => {
      ctx.CompileController.wordcount(ctx.req, ctx.res, ctx.next)
      ctx.CompileManager.wordcount
        .calledWith(ctx.project_id, ctx.user_id, ctx.file, ctx.image, null)
        .should.equal(true)
    })

    it('should mark the compile of the user as just accessed', ctx => {
      ctx.CompileController.wordcount(ctx.req, ctx.res, ctx.next)
      expect(
        ctx.CompileState.getLastUse(`${ctx.project_id}-${ctx.user_id}`)
      ).to.be.above(0)
    })

    it('should return the texcount info', ctx => {
      ctx.CompileController.wordcount(ctx.req, ctx.res, ctx.next)
      ctx.res.json
        .calledWith({
          texcount: ctx.texcount,
        })
        .should.equal(true)
    })
  })

  describe('wordcountWithSync', () => {
    beforeEach(ctx => {
      ctx.file = 'main.tex'
      ctx.project_id = '60a8c1d1e5e0a10123456789'
      ctx.req.params = {
        project_id: ctx.project_id,
        user_id: (ctx.user_id = '60a8c1d1e5e0a10123456780'),
      }
      ctx.req.query = {
        file: ctx.file,
        image: (ctx.image = 'example.com/image'),
      }
      ctx.req.body = {
        compile: {
          options: {},
          rootResourcePath: ctx.file,
          resources: [{ path: ctx.file, content: 'hello' }],
        },
      }
      ctx.res.json = sinon.stub()
      ctx.res.status = sinon.stub().returns({ send: sinon.stub() })

      ctx.request = { resources: ctx.req.body.compile.resources }
      ctx.RequestParser.parse = sinon.stub().callsArgWith(1, null, ctx.request)
      ctx.CompileManager.wordcount = sinon
        .stub()
        .callsArgWith(5, null, (ctx.texcount = ['mock-texcount']))
    })

    it('should pass the parsed request through to the compile manager', ctx => {
      ctx.CompileController.wordcountWithSync(ctx.req, ctx.res, ctx.next)
      ctx.CompileManager.wordcount
        .calledWith(
          ctx.project_id,
          ctx.user_id,
          ctx.file,
          ctx.image,
          ctx.request
        )
        .should.equal(true)
      ctx.request.project_id.should.equal(ctx.project_id)
    })

    it('should mark the compile of the user as just accessed', ctx => {
      ctx.CompileController.wordcountWithSync(ctx.req, ctx.res, ctx.next)
      expect(
        ctx.CompileState.getLastUse(`${ctx.project_id}-${ctx.user_id}`)
      ).to.be.above(0)
    })

    it('should return the texcount info', ctx => {
      ctx.CompileController.wordcountWithSync(ctx.req, ctx.res, ctx.next)
      ctx.res.json
        .calledWith({
          texcount: ctx.texcount,
        })
        .should.equal(true)
    })

    it('should return a 423 when a compile is in progress', ctx => {
      ctx.CompileManager.wordcount = sinon
        .stub()
        .callsArgWith(5, new Errors.AlreadyCompilingError('locked'))
      ctx.CompileController.wordcountWithSync(ctx.req, ctx.res, ctx.next)
      ctx.res.status.calledWith(423).should.equal(true)
    })
  })

  describe('clearCache', () => {
    beforeEach(ctx => {
      ctx.req.params = {
        project_id: (ctx.project_id = 'project-id-123'),
        user_id: (ctx.user_id = '60a8c1d1e5e0a10123456780'),
      }
      ctx.CompileManager.stopCompile = sinon.stub().yields(null)
      ctx.clear = () =>
        new Promise(resolve => {
          ctx.res.sendStatus = sinon.stub().callsFake(resolve)
          ctx.next = sinon.stub().callsFake(resolve)
          ctx.CompileController.clearCache(ctx.req, ctx.res, ctx.next)
        })
    })

    it('should stop the compile, and remove it with its caches', async ctx => {
      await ctx.clear()
      expect(ctx.CompileManager.stopCompile).to.have.been.calledWith(
        ctx.project_id,
        ctx.user_id
      )
      expect(ctx.removeCompile).to.have.been.calledWith(
        `${ctx.project_id}-${ctx.user_id}`,
        'cleared'
      )
      expect(ctx.res.sendStatus).to.have.been.calledWith(204)
    })

    it('should answer 423 when a compile took the lock first', async ctx => {
      ctx.removeCompile.resolves(false)
      await ctx.clear()
      expect(ctx.res.sendStatus).to.have.been.calledWith(423)
    })

    it('should pass on a failed removal', async ctx => {
      const err = new Error('disk on fire')
      ctx.removeCompile.rejects(err)
      await ctx.clear()
      expect(ctx.next).to.have.been.calledWith(err)
    })
  })
})
