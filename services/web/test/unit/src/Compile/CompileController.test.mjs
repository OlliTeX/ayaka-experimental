import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import MockRequest from '../helpers/MockRequest.mjs'
import MockResponse from '../helpers/MockResponse.mjs'
import { Headers } from 'node-fetch'
import { ReadableString } from '@overleaf/stream-utils'
import { RequestFailedError } from '@overleaf/fetch-utils'
import { setReqValidationModeForTests } from '@overleaf/validation-tools'
import { asZodError } from '@overleaf/validation-tools/testUtils.js'

const modulePath = '../../../../app/src/Features/Compile/CompileController.mjs'

describe('CompileController', function () {
  beforeEach(async function (ctx) {
    ctx.user_id = 'aaaaaaaaaaaaaaaaaaaaaaaa'
    ctx.user = {
      _id: ctx.user_id,
      email: 'user@example.com',
      features: {
        compileGroup: 'premium',
        compileTimeout: 100,
      },
    }
    ctx.ClsiCacheController = {
      _downloadFromCacheWithParams: sinon.stub().resolves(),
    }
    ctx.CompileManager = {
      promises: {
        compile: sinon.stub(),
        getProjectCompileLimits: sinon.stub().resolves({
          compileBackendClass: 'free',
          compileGroup: 'standard',
        }),
        syncTeX: sinon.stub(),
      },
    }
    ctx.ClsiManager = {
      promises: {},
    }
    ctx.UserGetter = { getUser: sinon.stub() }
    ctx.rateLimiter = {
      consume: sinon.stub().resolves(),
    }
    ctx.RateLimiter = {
      RateLimiter: sinon.stub().returns(ctx.rateLimiter),
    }
    ctx.settings = {
      apis: {
        clsi: {
          url: 'http://clsi.example.com:3013',
          downloadHost: 'http://clsi.example.com:8080',
          submissionCompileBackendClass: 'free',
        },
        clsi_priority: {
          url: 'http://clsi-priority.example.com',
        },
      },
      defaultFeatures: {
        compileGroup: 'standard',
        compileTimeout: 60,
      },
      clsiCookie: {
        key: 'cookie-key',
      },
      moduleImportSequence: [],
      overleaf: {},
    }
    ctx.ClsiCookieManager = {
      promises: {
        getServerId: sinon.stub().resolves('clsi-server-id-from-redis'),
      },
    }
    ctx.SessionManager = {
      getLoggedInUserId: sinon.stub().returns(ctx.user_id),
      getSessionUser: sinon.stub().returns(ctx.user),
      isUserLoggedIn: sinon.stub().returns(true),
    }
    ctx.pipeline = sinon.stub().callsFake(async (stream, res) => {
      if (res.callback) res.callback()
    })
    ctx.clsiStream = new ReadableString('{}')
    ctx.clsiResponse = {
      headers: new Headers({
        'Content-Length': '2',
        'Content-Type': 'application/json',
      }),
    }
    ctx.fetchUtils = {
      fetchStreamWithResponse: sinon.stub().resolves({
        stream: ctx.clsiStream,
        response: ctx.clsiResponse,
      }),
      RequestFailedError,
    }

    vi.doMock('stream/promises', () => ({
      pipeline: ctx.pipeline,
    }))

    ctx.Metrics = {
      inc: sinon.stub(),
      Timer: sinon.stub().returns({ done: sinon.stub(), labels: {} }),
    }
    vi.doMock('@overleaf/metrics', () => ({ default: ctx.Metrics }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.settings,
    }))

    vi.doMock('@overleaf/fetch-utils', () => ctx.fetchUtils)

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: (ctx.ProjectGetter = {
        promises: {},
      }),
    }))

    vi.doMock(
      '../../../../app/src/Features/Compile/ClsiCacheController',
      () => ({
        default: ctx.ClsiCacheController,
      })
    )

    vi.doMock('../../../../app/src/Features/Compile/CompileManager', () => ({
      default: ctx.CompileManager,
    }))

    vi.doMock('../../../../app/src/Features/User/UserGetter', () => ({
      default: ctx.UserGetter,
    }))

    vi.doMock('../../../../app/src/Features/Compile/ClsiManager', () => ({
      default: ctx.ClsiManager,
    }))

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager',
      () => ({
        default: ctx.SessionManager,
      })
    )

    vi.doMock(
      '../../../../app/src/infrastructure/RateLimiter.mjs',
      () => ctx.RateLimiter
    )

    vi.doMock('../../../../app/src/Features/Compile/ClsiCookieManager', () => ({
      default: () => ctx.ClsiCookieManager,
    }))

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestHandler',
      () => ({
        default: {
          featureFlagEnabled: (ctx.featureFlagEnabled = sinon
            .stub()
            .yields(null, false)),
          promises: {
            featureFlagEnabled: (ctx.featureFlagEnabledPromise = sinon
              .stub()
              .resolves(false)),
          },
          getPercentile: (ctx.getPercentile = sinon.stub().returns(1)),
        },
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager',
      () => ({
        default: (ctx.AnalyticsManager = {
          recordEventForSession: sinon.stub(),
          recordEventForSessionIds: sinon.stub(),
          recordEventForUserInBackground: sinon.stub(),
          getIdsFromSession: sinon
            .stub()
            .returns({ analyticsId: 'a1', userId: ctx.user_id }),
          getIsLabsUserFromSession: sinon.stub().returns(false),
        }),
      })
    )

    ctx.CompileController = (await import(modulePath)).default
    ctx.projectId = 'abc123def456abc123def456'
    ctx.build_id = '18fbe9e7564-30dcb2f71250c690'
    ctx.next = sinon.stub().callsFake(err => {
      // Flag unexpected next calls.
      throw err
    })
    ctx.req = new MockRequest(vi)
    ctx.res = new MockResponse(vi)
    ctx.res = new MockResponse(vi)
  })

  describe('compile', function () {
    beforeEach(function (ctx) {
      ctx.req.params = { Project_id: ctx.projectId }
      ctx.req.session = {}
      ctx.CompileManager.promises.compile = sinon.stub().resolves({
        status: (ctx.status = 'success'),
        outputFiles: (ctx.outputFiles = [
          {
            path: 'output.pdf',
            url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/id/output.pdf`,
            type: 'pdf',
          },
        ]),
        clsiServerId: undefined,
        limits: undefined,
        validationProblems: undefined,
        stats: undefined,
        timings: undefined,
        outputUrlPrefix: undefined,
        buildId: ctx.build_id,
      })
    })

    describe('pdfDownloadDomain', function () {
      beforeEach(function (ctx) {
        ctx.settings.pdfDownloadDomain = 'https://compiles.overleaf.test'
      })

      describe('when clsi does not emit zone prefix', function () {
        beforeEach(async function (ctx) {
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        })

        it('should add domain verbatim', function (ctx) {
          ctx.res.statusCode.should.equal(200)
          ctx.res.body.should.equal(
            JSON.stringify({
              status: ctx.status,
              buildId: ctx.build_id,
              outputFiles: [
                {
                  path: 'output.pdf',
                  url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/id/output.pdf`,
                  type: 'pdf',
                },
              ],
              outputFilesArchive: {
                path: 'output.zip',
                url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.zip`,
                type: 'zip',
              },
              pdfDownloadDomain: 'https://compiles.overleaf.test',
            })
          )
        })
      })

      describe('when clsi emits a zone prefix', function () {
        beforeEach(async function (ctx) {
          ctx.CompileManager.promises.compile = sinon.stub().resolves({
            status: (ctx.status = 'success'),
            outputFiles: (ctx.outputFiles = [
              {
                path: 'output.pdf',
                url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/id/output.pdf`,
                type: 'pdf',
              },
            ]),
            clsiServerId: undefined,
            limits: undefined,
            validationProblems: undefined,
            stats: undefined,
            timings: undefined,
            outputUrlPrefix: '/zone/b',
            buildId: ctx.build_id,
          })
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        })

        it('should add the zone prefix', function (ctx) {
          ctx.res.statusCode.should.equal(200)
          ctx.res.body.should.equal(
            JSON.stringify({
              status: ctx.status,
              buildId: ctx.build_id,
              outputFiles: [
                {
                  path: 'output.pdf',
                  url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/id/output.pdf`,
                  type: 'pdf',
                },
              ],
              outputFilesArchive: {
                path: 'output.zip',
                url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.zip`,
                type: 'zip',
              },
              outputUrlPrefix: '/zone/b',
              pdfDownloadDomain: 'https://compiles.overleaf.test/zone/b',
            })
          )
        })
      })
    })

    it('should reject an invalid compile analytics trigger', async function (ctx) {
      ctx.req.query.compile_trigger = 'not-a-trigger'
      ctx.next = sinon.stub()
      setReqValidationModeForTests('enforce')
      try {
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      } finally {
        setReqValidationModeForTests(null)
      }

      expect(ctx.next).to.have.been.calledWithMatch({
        name: 'InvalidRequestError',
      })
      expect(ctx.CompileManager.promises.compile).not.to.have.been.called
    })

    describe('with a wait override', function () {
      beforeEach(function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(sinon.match.any, sinon.match.any, 'compile-from-history')
          .resolves(true)
        ctx.req.body = { async: true, waitOverrideMs: 15_000 }
        ctx.CompileManager.promises.compile = sinon.stub().resolves({
          status: 'pending',
          outputFiles: [],
          buildId: ctx.build_id,
        })
      })

      it('should pass it on where tests may make a compile wait', async function (ctx) {
        ctx.settings.allowCompileWaitOverride = true
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2]
        ).to.include({ async: true, waitOverrideMs: 15_000 })
      })

      it('should drop it elsewhere', async function (ctx) {
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2]
        ).not.to.have.property('waitOverrideMs')
      })
    })

    describe('when the editor asks for an async compile', function () {
      beforeEach(async function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(sinon.match.any, sinon.match.any, 'compile-from-history')
          .resolves(true)
        ctx.req.body = { async: true }
        ctx.CompileManager.promises.compile = sinon.stub().resolves({
          status: 'pending',
          outputFiles: [],
          buildId: ctx.build_id,
          clsiServerId: 'clsi-1',
          limits: {
            compileGroup: 'standard',
            compileBackendClass: 'n2d',
            timeout: 60,
          },
          stateVersion: 0,
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should send no wait override that was not asked for', function (ctx) {
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2]
        ).not.to.have.property('waitOverrideMs')
      })

      it('should ask for an async compile', function (ctx) {
        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({ async: true })
        )
      })

      it('should answer with the build to wait for', function (ctx) {
        expect(JSON.parse(ctx.res.body)).to.include({
          status: 'pending',
          buildId: ctx.build_id,
          compileGroup: 'standard',
          compileBackendClass: 'n2d',
          clsiServerId: 'clsi-1',
          stateVersion: 0,
        })
      })

      it('should not record the result of a compile still running', function (ctx) {
        expect(ctx.AnalyticsManager.recordEventForSessionIds).not.to.have.been
          .called
      })

      it('should send what it needs to record the build once it is done', function (ctx) {
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2].asyncContext
        ).to.deep.equal({
          analyticsId: 'a1',
          userId: ctx.user_id,
          isLabsUser: false,
          isAutoCompile: false,
          stopOnFirstError: false,
          isDraftMode: false,
          isOptimizedCompiles: false,
        })
      })

      it('should keep frontend analytics in the async build context', async function (ctx) {
        ctx.req.query.compile_mode_setting = 'page'
        ctx.req.query.compile_trigger = 'shortcut'

        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(
          ctx.CompileManager.promises.compile.lastCall.args[2].asyncContext
        ).to.include({
          compileModeSetting: 'page',
          compileTrigger: 'shortcut',
        })
      })
    })

    describe('when the editor compiles from history without async', function () {
      beforeEach(async function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(sinon.match.any, sinon.match.any, 'compile-from-history')
          .resolves(true)
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should send what it needs to record the build web waits for', function (ctx) {
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2].asyncContext
        ).to.deep.include({ analyticsId: 'a1', userId: ctx.user_id })
      })
    })

    describe('when a sync compile is done', function () {
      beforeEach(function (ctx) {
        ctx.compileResult = fields => {
          const result = {
            status: 'success',
            outputFiles: [],
            buildId: ctx.build_id,
            clsiServerId: 'clsi-1',
            instanceType: 'c4d',
            limits: {
              compileGroup: 'standard',
              compileBackendClass: 'n2d',
              timeout: 60,
              ownerAnalyticsId: 'o1',
            },
            stats: {
              'latex-runs': 1,
              'optimisable-png-count': 1,
              projectHasUnconvertedPngs: 1,
            },
            timings: { compileE2E: 1234 },
            compiler: 'pdflatex',
            texliveVersion: '2026.rolling',
            ...fields,
          }
          ctx.CompileManager.promises.compile = sinon.stub().resolves(result)
        }
      })

      it('should record the result of the compile', async function (ctx) {
        ctx.compileResult({})
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForSessionIds
        ).to.have.been.calledWith(
          { analyticsId: 'a1', userId: ctx.user_id, isLabsUser: false },
          'compile-result-backend',
          sinon.match({
            projectId: ctx.projectId,
            ownerAnalyticsId: 'o1',
            status: 'success',
            compileTime: 1234,
            timeout: 60,
            server: 'faster',
            clsiServerId: 'clsi-1',
            instanceType: 'c4d',
          })
        )
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(ctx.user_id, 'compile-with-optimizable-pngs')
      })

      it('should record visible region analytics', async function (ctx) {
        ctx.req.query.compile_mode_setting = 'page'
        ctx.req.query.compile_trigger = 'button'
        ctx.compileResult({
          stats: {
            'checkpoint-vor-restored-compile': 1,
            'latex-runs': 1,
          },
        })

        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(
          ctx.AnalyticsManager.recordEventForSessionIds
        ).to.have.been.calledWith(
          sinon.match.any,
          'compile-result-backend',
          sinon.match({
            compiler: 'pdflatex',
            texliveVersion: '2026.rolling',
            compileModeSetting: 'page',
            compileModeActual: 'vor-compile',
            compileTrigger: 'button',
          })
        )
      })

      for (const [compileModeActual, stats] of [
        ['full', {}],
        ['restored', { 'checkpoint-restored': 1 }],
        [
          'vor-compile',
          {
            'checkpoint-restored': 1,
            'checkpoint-vor-restored-compile': 1,
          },
        ],
        [
          'vor-scroll',
          {
            'checkpoint-restored': 1,
            'checkpoint-vor-restored-compile': 1,
            'checkpoint-vor-restored-scroll': 1,
          },
        ],
      ]) {
        it(`should record ${compileModeActual} as the actual compile mode`, async function (ctx) {
          ctx.compileResult({ stats })
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
          expect(
            ctx.AnalyticsManager.recordEventForSessionIds
          ).to.have.been.calledWith(
            sinon.match.any,
            'compile-result-backend',
            sinon.match({ compileModeActual })
          )
        })
      }

      it('should not record an async build another caller had first', async function (ctx) {
        ctx.compileResult({ first: false })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(ctx.AnalyticsManager.recordEventForSessionIds).not.to.have.been
          .called
        expect(ctx.AnalyticsManager.recordEventForUserInBackground).not.to.have
          .been.called
      })

      it('should count the first answer of an async build it joined', async function (ctx) {
        ctx.compileResult({ first: true })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(ctx.Metrics.inc).to.have.been.calledWith(
          'compile-async-first-answer',
          1,
          { status: 'success' }
        )
        expect(ctx.AnalyticsManager.recordEventForSessionIds).to.have.been
          .calledOnce
      })

      it('should record a joined build with the originating analytics context', async function (ctx) {
        ctx.req.query.compile_mode_setting = 'document'
        ctx.req.query.compile_trigger = 'shortcut'
        ctx.compileResult({
          first: true,
          asyncContext: {
            analyticsId: 'originating-analytics-id',
            userId: 'originating-user-id',
            isLabsUser: true,
            compileModeSetting: 'page',
            compileTrigger: 'initial',
            compiler: 'pdflatex',
            texliveVersion: '2026.rolling',
            isAutoCompile: true,
            stopOnFirstError: false,
            isDraftMode: false,
            isOptimizedCompiles: false,
            limits: { ownerAnalyticsId: 'o1', timeout: 60 },
          },
        })

        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(
          ctx.AnalyticsManager.recordEventForSessionIds
        ).to.have.been.calledWith(
          {
            analyticsId: 'originating-analytics-id',
            userId: 'originating-user-id',
            isLabsUser: true,
          },
          'compile-result-backend',
          sinon.match({
            compileModeSetting: 'page',
            compileTrigger: 'initial',
          })
        )
      })

      it('should not attribute a joined build without context to the joiner', async function (ctx) {
        ctx.CompileManager.promises.compile = sinon
          .stub()
          .callsFake(async (projectId, userId, options) => {
            options.buildId = 'aaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb'
            return {
              status: 'success',
              outputFiles: [],
              buildId: 'cccccccccccccccc-dddddddddddddddd',
              first: true,
              limits: {
                ownerAnalyticsId: 'o1',
                timeout: 60,
              },
            }
          })

        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.AnalyticsManager.recordEventForSessionIds).not.to.have.been
          .called
        expect(ctx.AnalyticsManager.recordEventForUserInBackground).not.to.have
          .been.called
      })
    })

    describe('when the editor asks for an async compile without compiling from history', function () {
      beforeEach(async function (ctx) {
        ctx.req.body = { async: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should compile synchronously', function (ctx) {
        // only a compile from history compiles asynchronously, see clsi
        expect(
          ctx.CompileManager.promises.compile.firstCall.args[2]
        ).not.to.have.property('async')
      })
    })

    describe('when not an auto compile', function () {
      beforeEach(async function (ctx) {
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should look up the user id', function (ctx) {
        ctx.SessionManager.getLoggedInUserId
          .calledWith(ctx.req.session)
          .should.equal(true)
      })

      it('should do the compile without the auto compile flag', function (ctx) {
        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          {
            isAutoCompile: false,
            compileFromClsiCache: true,
            populateClsiCache: true,
            compileFromHistory: false,
            enablePdfCaching: false,
            fileLineErrors: false,
            stopOnFirstError: false,
            editorId: undefined,
            rootResourcePath: undefined,
          }
        )
      })

      it('should set the content-type of the response to application/json', function (ctx) {
        ctx.res.type.should.equal('application/json')
      })

      it('should send a successful response reporting the status and files', function (ctx) {
        ctx.res.statusCode.should.equal(200)
        ctx.res.body.should.equal(
          JSON.stringify({
            status: ctx.status,
            buildId: ctx.build_id,
            outputFiles: ctx.outputFiles,
            outputFilesArchive: {
              path: 'output.zip',
              url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.zip`,
              type: 'zip',
            },
          })
        )
      })
    })

    describe('when an auto compile', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = { auto_compile: 'true' }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should do the compile with the auto compile flag', function (ctx) {
        ctx.CompileManager.promises.compile.should.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          {
            isAutoCompile: true,
            compileFromClsiCache: true,
            populateClsiCache: true,
            compileFromHistory: false,
            enablePdfCaching: false,
            fileLineErrors: false,
            stopOnFirstError: false,
            editorId: undefined,
            rootResourcePath: undefined,
          }
        )
      })
    })

    describe('with the draft attribute', function () {
      beforeEach(async function (ctx) {
        ctx.req.body = { draft: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should do the compile without the draft compile flag', function (ctx) {
        ctx.CompileManager.promises.compile.should.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          {
            isAutoCompile: false,
            compileFromClsiCache: true,
            populateClsiCache: true,
            compileFromHistory: false,
            enablePdfCaching: false,
            draft: true,
            fileLineErrors: false,
            stopOnFirstError: false,
            editorId: undefined,
            rootResourcePath: undefined,
          }
        )
      })
    })

    describe('with the vorEndPage attribute', function () {
      describe('when checkpointing compiles are enabled', function () {
        beforeEach(async function (ctx) {
          ctx.featureFlagEnabledPromise
            .withArgs(sinon.match.any, sinon.match.any, 'png2pdf')
            .resolves(true)
          ctx.featureFlagEnabledPromise
            .withArgs(
              sinon.match.any,
              sinon.match.any,
              'compile-visible-region'
            )
            .resolves(true)
          ctx.req.body = {
            optimizedCompiles: true,
            vor: true,
            vorEndPage: 7,
            vorViewPage: 5,
          }
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        })

        it('should do the compile with checkpointing and the end page', function (ctx) {
          ctx.CompileManager.promises.compile.should.have.been.calledWith(
            ctx.projectId,
            ctx.user_id,
            {
              isAutoCompile: false,
              compileFromClsiCache: true,
              populateClsiCache: true,
              compileFromHistory: false,
              enablePdfCaching: false,
              fileLineErrors: false,
              stopOnFirstError: false,
              editorId: undefined,
              rootResourcePath: undefined,
              optimizedCompiles: true,
              checkpointing: true,
              vor: true,
              vorEndPage: 7,
              vorViewPage: 5,
            }
          )
        })
      })

      describe('when the client asks for a compile without checkpointing', function () {
        beforeEach(async function (ctx) {
          ctx.featureFlagEnabledPromise
            .withArgs(sinon.match.any, sinon.match.any, 'png2pdf')
            .resolves(true)
          ctx.featureFlagEnabledPromise
            .withArgs(
              sinon.match.any,
              sinon.match.any,
              'compile-visible-region'
            )
            .resolves(true)
          ctx.req.body = {
            optimizedCompiles: true,
            vor: true,
            checkpointing: false,
          }
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        })

        it('should not enable checkpointing', function (ctx) {
          const options = ctx.CompileManager.promises.compile.lastCall.args[2]
          expect(options.optimizedCompiles).to.equal(true)
          expect(options.checkpointing).to.be.undefined
        })
      })

      describe('when checkpointing compiles are not enabled', function () {
        beforeEach(async function (ctx) {
          ctx.req.body = { vor: true, vorEndPage: 7, vorViewPage: 5 }
          await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        })

        it('should ignore the end page', function (ctx) {
          const options = ctx.CompileManager.promises.compile.lastCall.args[2]
          expect(options.vor).to.be.undefined
          expect(options.vorEndPage).to.be.undefined
          expect(options.vorViewPage).to.be.undefined
          expect(options.optimizedCompiles).to.be.undefined
          expect(options.checkpointing).to.be.undefined
        })
      })
    })

    describe('with an editor id', function () {
      beforeEach(async function (ctx) {
        ctx.req.body = { editorId: '550e8400-e29b-41d4-a716-446655440000' }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should pass the editor id to the compiler', function (ctx) {
        ctx.CompileManager.promises.compile.should.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          {
            isAutoCompile: false,
            compileFromClsiCache: true,
            populateClsiCache: true,
            compileFromHistory: false,
            enablePdfCaching: false,
            fileLineErrors: false,
            stopOnFirstError: false,
            editorId: '550e8400-e29b-41d4-a716-446655440000',
            rootResourcePath: undefined,
          }
        )
      })
    })
    describe('with the png2pdf split test enabled', function () {
      beforeEach(function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(ctx.req, ctx.res, 'png2pdf', sinon.match.any)
          .resolves(true)
      })

      it('should pass the setting through to the compile options', async function (ctx) {
        ctx.req.body = { optimizedCompiles: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({ optimizedCompiles: true })
        )
      })

      it('should accept the legacy png2pdf field from an editor on the previous deployment', async function (ctx) {
        // TODO: remove alongside the body.png2pdf fallback in CompileController
        ctx.req.body = { png2pdf: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({ optimizedCompiles: true })
        )
      })

      it('should prefer the current field when an editor sends both', async function (ctx) {
        ctx.req.body = { optimizedCompiles: false, png2pdf: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({ optimizedCompiles: false })
        )
      })

      it('should not enable the optimisation when the client leaves it out', async function (ctx) {
        ctx.req.body = {}
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({ optimizedCompiles: false })
        )
      })

      it('should not enable checkpointing without the compile-visible-region split test', async function (ctx) {
        ctx.req.body = { optimizedCompiles: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        const options = ctx.CompileManager.promises.compile.lastCall.args[2]
        expect(options.optimizedCompiles).to.equal(true)
        expect(options).to.not.have.property('checkpointing')
      })

      it('should not enable checkpointing without a VOR client', async function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(ctx.req, ctx.res, 'compile-visible-region', sinon.match.any)
          .resolves(true)
        ctx.req.body = { optimizedCompiles: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        const options = ctx.CompileManager.promises.compile.lastCall.args[2]
        expect(options).to.not.have.property('checkpointing')
      })

      it('should enable checkpointing for a VOR client in the compile-visible-region split test', async function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(ctx.req, ctx.res, 'compile-visible-region', sinon.match.any)
          .resolves(true)
        ctx.req.body = { optimizedCompiles: true, vor: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        expect(ctx.CompileManager.promises.compile).to.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          sinon.match({
            optimizedCompiles: true,
            checkpointing: true,
            vor: true,
          })
        )
      })
    })

    describe('with the png2pdf split test disabled', function () {
      it('should ignore the option the client sent', async function (ctx) {
        ctx.req.body = { optimizedCompiles: true }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)

        const options = ctx.CompileManager.promises.compile.lastCall.args[2]
        expect(options).to.not.have.property('optimizedCompiles')
      })
    })

    describe('with a rootResourcePath', function () {
      beforeEach(async function (ctx) {
        ctx.req.body = { rootResourcePath: 'foo.tex' }
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
      })

      it('should pass the rootResourcePath to the compiler', function (ctx) {
        ctx.CompileManager.promises.compile.should.have.been.calledWith(
          ctx.projectId,
          ctx.user_id,
          {
            isAutoCompile: false,
            compileFromClsiCache: true,
            populateClsiCache: true,
            compileFromHistory: false,
            enablePdfCaching: false,
            fileLineErrors: false,
            stopOnFirstError: false,
            editorId: undefined,
            rootResourcePath: 'foo.tex',
          }
        )
      })
    })

    describe('compile-with-optimizable-pngs analytics event', function () {
      it('records the event when the project has an unconverted png', async function (ctx) {
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            // clsi always sets 'optimisable-png-count' alongside
            // projectHasUnconvertedPngs (see HistoryResourceWriter.js).
            'optimisable-png-count': 1,
            'include-image-all': 3,
            projectHasUnconvertedPngs: 1,
            'latex-runs': 1,
          },
          timings: { 'include-image-all': 123, compileE2E: 200 },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          {
            projectId: ctx.projectId,
            optimizablePngCount: 1,
            optimizedPngCount: 0,
            optimizedImageInclusionTime: 0,
            totalImages: 3,
            totalImageInclusionTime: 123,
            isOptimizedCompiles: false,
            compiler: undefined,
            compileTime: 200,
            isDraftMode: false,
            status: 'success',
            latexRuns: 1,
          }
        )
      })

      it('reports isOptimizedCompiles when the optimisations are enabled', async function (ctx) {
        ctx.featureFlagEnabledPromise
          .withArgs(ctx.req, ctx.res, 'png2pdf', sinon.match.any)
          .resolves(true)
        ctx.req.body = { optimizedCompiles: true }
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            'optimisable-png-count': 1,
            'include-image-all': 3,
            projectHasUnconvertedPngs: 1,
            'latex-runs': 1,
          },
          timings: { 'include-image-all': 123, compileE2E: 200 },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          sinon.match({ isOptimizedCompiles: true })
        )
      })

      it('records the event when the compile included optimised pngs', async function (ctx) {
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            'include-image-optimised': 2,
            'include-image-all': 5,
            projectHasUnconvertedPngs: 0,
            'latex-runs': 1,
          },
          timings: {
            'include-image-optimised': 12,
            'include-image-all': 34,
            compileE2E: 300,
          },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          {
            projectId: ctx.projectId,
            // Falls back to the optimised-image count when 'optimisable-png-count'
            // is absent from stats (e.g. an older clsi that predates the field).
            optimizablePngCount: 2,
            optimizedPngCount: 2,
            optimizedImageInclusionTime: 12,
            totalImages: 5,
            totalImageInclusionTime: 34,
            isOptimizedCompiles: false,
            compiler: undefined,
            compileTime: 300,
            isDraftMode: false,
            status: 'success',
            latexRuns: 1,
          }
        )
      })

      it('normalises the included image count for multiple runs', async function (ctx) {
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            'include-image-optimised': 6,
            'include-image-all': 15,
            projectHasUnconvertedPngs: 0,
            'latex-runs': 3,
          },
          timings: {
            'include-image-optimised': 12,
            'include-image-all': 34,
            compileE2E: 300,
          },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          {
            projectId: ctx.projectId,
            // Falls back to the optimised-image count when 'optimisable-png-count'
            // is absent from stats (e.g. an older clsi that predates the field).
            optimizablePngCount: 2,
            optimizedPngCount: 2,
            optimizedImageInclusionTime: 12,
            totalImages: 5,
            totalImageInclusionTime: 34,
            isOptimizedCompiles: false,
            compiler: undefined,
            compileTime: 300,
            isDraftMode: false,
            status: 'success',
            latexRuns: 3,
          }
        )
      })

      it('prefers the optimisable-png-count stat over the optimised-image count when both are present', async function (ctx) {
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            'optimisable-png-count': 5,
            'include-image-optimised': 2,
            'include-image-all': 5,
            projectHasUnconvertedPngs: 1,
            'latex-runs': 1,
          },
          timings: {
            'include-image-optimised': 12,
            'include-image-all': 34,
            compileE2E: 400,
          },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          {
            projectId: ctx.projectId,
            optimizablePngCount: 5,
            optimizedPngCount: 2,
            optimizedImageInclusionTime: 12,
            totalImages: 5,
            totalImageInclusionTime: 34,
            isOptimizedCompiles: false,
            compiler: undefined,
            compileTime: 400,
            isDraftMode: false,
            status: 'success',
            latexRuns: 1,
          }
        )
      })

      it('includes the compile status, compile time, and draft mode', async function (ctx) {
        ctx.req.body = { draft: true }
        ctx.CompileManager.promises.compile.resolves({
          status: 'failure',
          outputFiles: [],
          stats: {
            'optimisable-png-count': 1,
            'include-image-all': 3,
            projectHasUnconvertedPngs: 1,
            'latex-runs': 1,
          },
          timings: { 'include-image-all': 123, compileE2E: 456 },
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(
          ctx.user_id,
          'compile-with-optimizable-pngs',
          {
            projectId: ctx.projectId,
            optimizablePngCount: 1,
            optimizedPngCount: 0,
            optimizedImageInclusionTime: 0,
            totalImages: 3,
            totalImageInclusionTime: 123,
            isOptimizedCompiles: false,
            compiler: undefined,
            compileTime: 456,
            isDraftMode: true,
            status: 'failure',
            latexRuns: 1,
          }
        )
      })

      it('does not record the event when there are no optimizable pngs', async function (ctx) {
        ctx.CompileManager.promises.compile.resolves({
          status: 'success',
          outputFiles: [],
          stats: {
            'include-image-all': 3,
            projectHasUnconvertedPngs: 0,
            'latex-runs': 1,
          },
          timings: {},
        })
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
          .been.called
      })

      it('does not record the event when stats are absent', async function (ctx) {
        await ctx.CompileController.compile(ctx.req, ctx.res, ctx.next)
        expect(ctx.AnalyticsManager.recordEventForUserInBackground).to.not.have
          .been.called
      })
    })
  })

  describe('stopCompile', function () {
    beforeEach(async function (ctx) {
      ctx.CompileManager.promises.stopCompile = sinon.stub().resolves()
      ctx.req.params = { Project_id: ctx.projectId }
      ctx.req.session = {}
      ctx.res.sendStatus = sinon.stub()
      await ctx.CompileController.stopCompile(ctx.req, ctx.res, ctx.next)
    })

    it('should stop the compile for the project', function (ctx) {
      ctx.CompileManager.promises.stopCompile
        .calledWith(ctx.projectId, ctx.user_id)
        .should.equal(true)
    })

    it('should return a 200', function (ctx) {
      ctx.res.sendStatus.calledWith(200).should.equal(true)
    })
  })

  describe('waitForCompile', function () {
    const buildId = '18fbe9e7564-30dcb2f71250c690'

    beforeEach(function (ctx) {
      ctx.ClsiManager.promises.waitForCompile = sinon.stub().resolves({
        status: 'success',
        outputFiles: [],
      })
      ctx.req.params = { Project_id: ctx.projectId, buildId }
      ctx.req.session = {}
      ctx.req.body = {
        compileGroup: 'standard',
        compileBackendClass: 'n2d',
        clsiServerId: 'clsi-1',
      }
      // the response closes when the caller leaves
      ctx.res.once = sinon.stub()
    })

    it('should stop waiting on clsi once the caller left', async function (ctx) {
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.res.once).to.have.been.calledWith('close')
      const signal = ctx.ClsiManager.promises.waitForCompile.lastCall.args[7]
      ctx.res.once.withArgs('close').yield()
      expect(signal.aborted).to.equal(true)
    })

    it('should answer nothing to a caller that left', async function (ctx) {
      ctx.ClsiManager.promises.waitForCompile.callsFake(async () => {
        ctx.res.once.withArgs('close').yield()
        throw new Error('This operation was aborted')
      })
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.res.body).to.be.undefined
    })

    it('should wait on the build of the user', async function (ctx) {
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.ClsiManager.promises.waitForCompile).to.have.been.calledWith(
        ctx.projectId,
        ctx.user_id,
        buildId,
        'clsi-1',
        { compileGroup: 'standard', compileBackendClass: 'n2d' },
        30_000
      )
      expect(JSON.parse(ctx.res.body)).to.include({ status: 'success' })
    })

    it('should answer with the new state of a pending build', async function (ctx) {
      ctx.ClsiManager.promises.waitForCompile.resolves({
        status: 'pending',
        outputFiles: [],
        stateVersion: 1,
      })
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(JSON.parse(ctx.res.body)).to.include({
        status: 'pending',
        stateVersion: 1,
      })
    })

    it('should let the editor compile again on a build that misses updates', async function (ctx) {
      ctx.ClsiManager.promises.waitForCompile.resolves({
        status: 'missing-updates',
        baseHistoryVersion: 41,
        outputFiles: [],
      })
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(JSON.parse(ctx.res.body)).to.include({ status: 'unavailable' })
    })

    it('should pass on the state of the build that the editor saw', async function (ctx) {
      ctx.req.body.stateVersion = 2
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.ClsiManager.promises.waitForCompile.lastCall.args[6]).to.equal(
        2
      )
    })

    it('should answer with the output archive and the download domain of the clsi', async function (ctx) {
      ctx.settings.pdfDownloadDomain = 'https://compiles.overleaf.test'
      ctx.ClsiManager.promises.waitForCompile.resolves({
        status: 'success',
        outputFiles: [],
        outputUrlPrefix: '/zone/b',
      })
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      const body = JSON.parse(ctx.res.body)
      expect(body.outputFilesArchive).to.deep.equal({
        path: 'output.zip',
        url: `/project/${ctx.projectId}/user/${ctx.user_id}/build/${buildId}/output/output.zip`,
        type: 'zip',
      })
      expect(body.outputUrlPrefix).to.equal('/zone/b')
      expect(body.pdfDownloadDomain).to.equal(
        'https://compiles.overleaf.test/zone/b'
      )
    })

    it('should leave the routing of the build to the compile answer', async function (ctx) {
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(JSON.parse(ctx.res.body)).not.to.have.any.keys(
        'buildId',
        'compileGroup',
        'compileBackendClass',
        'clsiServerId'
      )
    })

    it('should leave the PDF caching chunk size to the compile answer', async function (ctx) {
      ctx.settings.pdfCachingMinChunkSize = 1234
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(JSON.parse(ctx.res.body)).not.to.have.property(
        'pdfCachingMinChunkSize'
      )
    })

    it('should wait on the build of the project for an anonymous user', async function (ctx) {
      ctx.SessionManager.getLoggedInUserId.returns(null)
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.ClsiManager.promises.waitForCompile).to.have.been.calledWith(
        ctx.projectId,
        null,
        buildId
      )
    })

    it('should count the answers of the wait', async function (ctx) {
      await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
      expect(ctx.Metrics.inc).to.have.been.calledWith('compile-wait', 1, {
        status: 'success',
        path: 'editor',
      })
    })

    describe('with the answer of a build', function () {
      beforeEach(function (ctx) {
        ctx.answer = fields => {
          ctx.ClsiManager.promises.waitForCompile.resolves({
            status: 'success',
            outputFiles: [],
            stats: {
              isInitialCompile: 1,
              'latex-runs': 1,
              'optimisable-png-count': 1,
              projectHasUnconvertedPngs: 1,
            },
            timings: { compileE2E: 1234 },
            instanceType: 'c4d',
            asyncContext: {
              analyticsId: 'a2',
              userId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
              isLabsUser: true,
              isAutoCompile: true,
              stopOnFirstError: false,
              isDraftMode: false,
              isOptimizedCompiles: true,
              compiler: 'lualatex',
              limits: { ownerAnalyticsId: 'o1', timeout: 60 },
            },
            ...fields,
          })
        }
      })

      describe('that it got first', function () {
        beforeEach(async function (ctx) {
          ctx.answer({ first: true })
          await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
        })

        it('should record the result for the session that compiled', function (ctx) {
          expect(
            ctx.AnalyticsManager.recordEventForSessionIds
          ).to.have.been.calledWith(
            {
              analyticsId: 'a2',
              userId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
              isLabsUser: true,
            },
            'compile-result-backend',
            {
              projectId: ctx.projectId,
              ownerAnalyticsId: 'o1',
              status: 'success',
              compileTime: 1234,
              timeout: 60,
              server: 'faster',
              clsiServerId: 'clsi-1',
              instanceType: 'c4d',
              isAutoCompile: true,
              isInitialCompile: true,
              restoredClsiCache: false,
              stopOnFirstError: false,
              isDraftMode: false,
              isOptimizedCompiles: true,
              compiler: 'lualatex',
              compileModeActual: 'full',
            }
          )
        })

        it('should check the rollout for the session that compiled', function (ctx) {
          expect(ctx.getPercentile).to.have.been.calledWith(
            'a2',
            'compile-result-backend',
            'release'
          )
        })

        it('should record the images of the build for the user that compiled', function (ctx) {
          expect(
            ctx.AnalyticsManager.recordEventForUserInBackground
          ).to.have.been.calledWith(
            'bbbbbbbbbbbbbbbbbbbbbbbb',
            'compile-with-optimizable-pngs',
            sinon.match({
              projectId: ctx.projectId,
              isOptimizedCompiles: true,
              compiler: 'lualatex',
              status: 'success',
            })
          )
        })

        it('should count the first answer of the build', function (ctx) {
          expect(ctx.Metrics.inc).to.have.been.calledWith(
            'compile-async-first-answer',
            1,
            { status: 'success' }
          )
        })

        it('should keep what it records out of the answer', function (ctx) {
          const body = JSON.parse(ctx.res.body)
          expect(body).not.to.have.property('asyncContext')
          expect(body).not.to.have.property('first')
        })
      })

      describe('that another caller got first', function () {
        beforeEach(async function (ctx) {
          ctx.answer({ first: false })
          await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
        })

        it('should record nothing', function (ctx) {
          expect(ctx.AnalyticsManager.recordEventForSessionIds).not.to.have.been
            .called
          expect(ctx.AnalyticsManager.recordEventForUserInBackground).not.to
            .have.been.called
          expect(ctx.Metrics.inc).not.to.have.been.calledWith(
            'compile-async-first-answer'
          )
        })
      })

      describe('that it got first, of a build that failed in clsi', function () {
        beforeEach(async function (ctx) {
          ctx.answer({ first: true, status: 'error' })
          await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
        })

        it('should record the result', function (ctx) {
          expect(
            ctx.AnalyticsManager.recordEventForSessionIds
          ).to.have.been.calledWith(
            sinon.match.any,
            'compile-result-backend',
            sinon.match({ status: 'error' })
          )
        })

        it('should count the first answer of the build', function (ctx) {
          expect(ctx.Metrics.inc).to.have.been.calledWith(
            'compile-async-first-answer',
            1,
            { status: 'error' }
          )
        })
      })

      describe('that it got first, outside the rollout of the event', function () {
        beforeEach(async function (ctx) {
          ctx.getPercentile.returns(0)
          ctx.answer({ first: true })
          await ctx.CompileController.waitForCompile(ctx.req, ctx.res, ctx.next)
        })

        it('should not record the result', function (ctx) {
          expect(ctx.AnalyticsManager.recordEventForSessionIds).not.to.have.been
            .called
        })
      })
    })
  })

  describe('waitForCompileFromRealTime', function () {
    const buildId = '18fbe9e7564-30dcb2f71250c690'

    beforeEach(function (ctx) {
      ctx.ClsiManager.promises.waitForCompile = sinon.stub().resolves({
        status: 'success',
        outputFiles: [],
      })
      ctx.req.params = { Project_id: ctx.projectId, buildId }
      ctx.req.body = {
        userId: ctx.user_id,
        remoteIp: '192.0.2.1',
        compileGroup: 'standard',
        compileBackendClass: 'n2d',
        clsiServerId: 'clsi-1',
      }
      ctx.res.once = sinon.stub()
    })

    it('should wait on the build of the user', async function (ctx) {
      await ctx.CompileController.waitForCompileFromRealTime(
        ctx.req,
        ctx.res,
        ctx.next
      )
      expect(ctx.ClsiManager.promises.waitForCompile).to.have.been.calledWith(
        ctx.projectId,
        ctx.user_id,
        buildId,
        'clsi-1'
      )
      expect(JSON.parse(ctx.res.body).status).to.equal('success')
    })

    it('should wait on the build of the project for an anonymous user', async function (ctx) {
      ctx.req.body.userId = 'anonymous-user'
      await ctx.CompileController.waitForCompileFromRealTime(
        ctx.req,
        ctx.res,
        ctx.next
      )
      expect(ctx.ClsiManager.promises.waitForCompile).to.have.been.calledWith(
        ctx.projectId,
        null,
        buildId,
        'clsi-1',
        { compileGroup: 'standard', compileBackendClass: 'n2d' },
        15_000
      )
    })

    it('should pass on the state of the build that the editor saw', async function (ctx) {
      ctx.req.body.stateVersion = 2
      await ctx.CompileController.waitForCompileFromRealTime(
        ctx.req,
        ctx.res,
        ctx.next
      )
      expect(ctx.ClsiManager.promises.waitForCompile.lastCall.args[6]).to.equal(
        2
      )
    })

    it('should record the first answer of a build', async function (ctx) {
      ctx.ClsiManager.promises.waitForCompile.resolves({
        status: 'success',
        outputFiles: [],
        first: true,
        asyncContext: {
          analyticsId: 'a2',
          userId: ctx.user_id,
          isLabsUser: false,
          limits: { ownerAnalyticsId: 'o1', timeout: 60 },
        },
      })
      await ctx.CompileController.waitForCompileFromRealTime(
        ctx.req,
        ctx.res,
        ctx.next
      )
      expect(
        ctx.AnalyticsManager.recordEventForSessionIds
      ).to.have.been.calledWith(
        { analyticsId: 'a2', userId: ctx.user_id, isLabsUser: false },
        'compile-result-backend'
      )
      expect(ctx.Metrics.inc).to.have.been.calledWith('compile-wait', 1, {
        status: 'success',
        path: 'real-time',
      })
    })

    it('should wait on the build of the project without per-user compiles', async function (ctx) {
      ctx.settings.disablePerUserCompiles = true
      await ctx.CompileController.waitForCompileFromRealTime(
        ctx.req,
        ctx.res,
        ctx.next
      )
      expect(ctx.ClsiManager.promises.waitForCompile).to.have.been.calledWith(
        ctx.projectId,
        null,
        buildId,
        'clsi-1'
      )
    })
  })

  describe('compileSubmission', function () {
    beforeEach(function (ctx) {
      ctx.submission_id = 'sub-1234'
      ctx.req.params = { submission_id: ctx.submission_id }
      ctx.req.body = {}
      ctx.ClsiManager.promises.sendExternalRequest = sinon.stub().resolves({
        status: (ctx.status = 'success'),
        outputFiles: (ctx.outputFiles = ['mock-output-files']),
        clsiServerId: 'mock-server-id',
        validationProblems: null,
      })
    })

    it('should set the content-type of the response to application/json', async function (ctx) {
      await ctx.CompileController.compileSubmission(ctx.req, ctx.res, ctx.next)
      expect(ctx.res.contentType).toBeCalledWith('application/json')
    })

    it('should send a successful response reporting the status and files', async function (ctx) {
      await ctx.CompileController.compileSubmission(ctx.req, ctx.res, ctx.next)
      ctx.res.statusCode.should.equal(200)
      ctx.res.body.should.equal(
        JSON.stringify({
          status: ctx.status,
          outputFiles: ctx.outputFiles,
          clsiServerId: 'mock-server-id',
          validationProblems: null,
        })
      )
    })

    describe('with compileGroup and timeout', function () {
      beforeEach(function (ctx) {
        ctx.req.body = {
          compileGroup: 'special',
          timeout: 600,
        }
        ctx.CompileController.compileSubmission(ctx.req, ctx.res, ctx.next)
      })

      it('should use the supplied values', function (ctx) {
        ctx.ClsiManager.promises.sendExternalRequest.should.have.been.calledWith(
          ctx.submission_id,
          { compileGroup: 'special', timeout: 600 },
          { compileGroup: 'special', compileBackendClass: 'free', timeout: 600 }
        )
      })
    })

    describe('with other supported options but not compileGroup and timeout', function () {
      beforeEach(function (ctx) {
        ctx.req.body = {
          rootResourcePath: 'main.tex',
          compiler: 'lualatex',
          draft: true,
          check: 'validate',
        }
        ctx.CompileController.compileSubmission(ctx.req, ctx.res, ctx.next)
      })

      it('should use the other options but default values for compileGroup and timeout', function (ctx) {
        ctx.ClsiManager.promises.sendExternalRequest.should.have.been.calledWith(
          ctx.submission_id,
          {
            rootResourcePath: 'main.tex',
            compiler: 'lualatex',
            draft: true,
            check: 'validate',
          },
          {
            rootResourcePath: 'main.tex',
            compiler: 'lualatex',
            draft: true,
            check: 'validate',
            compileGroup: 'standard',
            compileBackendClass: 'free',
            timeout: 60,
          }
        )
      })
    })
  })

  describe('downloadPdf', function () {
    beforeEach(function (ctx) {
      ctx.clsiServerId = 'clsi-server-1'
      ctx.req.params = {
        Project_id: ctx.projectId,
        build_id: ctx.build_id,
      }
      ctx.req.query = { clsiserverid: ctx.clsiServerId }
      ctx.req.session = {}
      ctx.project = { name: 'test namè; 1' }
      ctx.ProjectGetter.promises.getProject = sinon.stub().resolves(ctx.project)
    })

    describe('logged-in', function () {
      beforeEach(async function (ctx) {
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
      })

      it('should look up the project', function (ctx) {
        ctx.ProjectGetter.promises.getProject
          .calledWith(ctx.projectId, { name: 1 })
          .should.equal(true)
      })

      it('should set the content-type of the response to application/pdf', function (ctx) {
        expect(ctx.res.contentType).toBeCalledWith('application/pdf')
      })

      it('should set the content-disposition header with a safe version of the project name', function (ctx) {
        expect(ctx.res.setContentDisposition).toBeCalledWith('inline', {
          filename: 'test_namè__1.pdf',
        })
      })

      it('should increment the pdf-downloads metric', function (ctx) {
        ctx.Metrics.inc.calledWith('pdf-downloads').should.equal(true)
      })

      it('should proxy the PDF from the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.pdf?clsiserverid=${ctx.clsiServerId}`
        )
      })
    })

    describe('with popupDownload', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          popupDownload: 'true',
        }
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
      })

      it('should set the content-disposition to attachment', function (ctx) {
        expect(ctx.res.setContentDisposition).toBeCalledWith('attachment', {
          filename: 'test_namè__1.pdf',
        })
      })
    })

    describe('anon', function () {
      beforeEach(async function (ctx) {
        ctx.SessionManager.getLoggedInUserId.returns(null)
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
      })

      it('should proxy the PDF from the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/build/${ctx.build_id}/output/output.pdf?clsiserverid=${ctx.clsiServerId}`
        )
      })
    })

    describe('with an enable_pdf_caching query param', function () {
      beforeEach(async function (ctx) {
        // output-files.ts appends this to the PDF download link whenever
        // pdf caching is enabled.
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          enable_pdf_caching: 'true',
        }
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
      })

      it('should not reject the request', function (ctx) {
        ctx.next.should.not.have.been.called
      })

      it('should proxy the PDF from the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.called
      })
    })

    describe('when rate-limited', function () {
      beforeEach(async function (ctx) {
        ctx.rateLimiter.consume.rejects({
          msBeforeNext: 250,
          remainingPoints: 0,
          consumedPoints: 5,
          isFirstInDuration: false,
        })
      })
      it('should return 500', async function (ctx) {
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
        expect(ctx.res.status).toBeCalledWith(429)
        ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
      })
    })

    describe('when rate-limit errors', function () {
      beforeEach(async function (ctx) {
        ctx.rateLimiter.consume.rejects(new Error('uh oh'))
      })
      it('should return 500', async function (ctx) {
        await ctx.CompileController.downloadPdf(ctx.req, ctx.res, ctx.next)
        expect(ctx.res.status).toBeCalledWith(500)
        ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
      })
    })
  })

  describe('getOutputZipFromClsi', function () {
    beforeEach(function (ctx) {
      ctx.clsiServerId = 'clsi-server-1'
      ctx.req.params = {
        Project_id: ctx.projectId,
        build_id: ctx.build_id,
      }
      ctx.req.query = { clsiserverid: ctx.clsiServerId }
      ctx.req.session = {}
      ctx.project = { name: 'test namè; 1' }
      ctx.ProjectGetter.promises.getProject = sinon.stub().resolves(ctx.project)
    })

    describe('free user', function () {
      beforeEach(async function (ctx) {
        await ctx.CompileController.getOutputZipFromClsi(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should look up the project', function (ctx) {
        ctx.ProjectGetter.promises.getProject
          .calledWith(ctx.projectId, { name: 1 })
          .should.equal(true)
      })

      it('should set the content-type of the response to application/zip', function (ctx) {
        expect(ctx.res.contentType).toBeCalledWith('application/zip')
      })

      it('should set the content-disposition header with a safe version of the project name', function (ctx) {
        expect(ctx.res.headers['Content-Disposition']).toEqual(
          'attachment; filename="test_namè__1-output.zip"'
        )
      })

      it('should proxy the PDF from the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          `${ctx.settings.apis.clsi.url}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.zip?compileBackendClass=free&clsiserverid=${ctx.clsiServerId}`
        )
      })
    })

    describe('premium user', function () {
      beforeEach(async function (ctx) {
        ctx.CompileManager.promises.getProjectCompileLimits = sinon
          .stub()
          .resolves({
            compileGroup: 'priority',
            compileBackendClass: 'premium',
          })
        await ctx.CompileController.getOutputZipFromClsi(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should proxy the PDF from the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          `${ctx.settings.apis.clsi.url}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.zip?compileBackendClass=premium&clsiserverid=${ctx.clsiServerId}`
        )
      })
    })

    describe('with the full query string buildFileList sends for the archive link', function () {
      beforeEach(async function (ctx) {
        // services/web/frontend/js/features/pdf-preview/util/file-list.ts
        // appends editorId/compileGroup to the shared params object, then
        // one `files` entry per archived file -- a single file arrives as
        // a bare string, not a one-element array. enable_pdf_caching is
        // appended separately (see output-files.ts) whenever pdf caching is
        // enabled.
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          editorId: 'e58b482a-3c9e-4de1-9a05-d5e2f1c8f8f0',
          compileGroup: 'priority',
          files: 'output.pdf',
          enable_pdf_caching: 'true',
        }
        await ctx.CompileController.getOutputZipFromClsi(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should not reject the request', function (ctx) {
        ctx.next.should.not.have.been.called
      })

      it('should proxy to the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.called
      })
    })

    describe('with multiple files in the query string', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          files: ['output.pdf', 'output.log'],
        }
        await ctx.CompileController.getOutputZipFromClsi(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should not reject the request', function (ctx) {
        ctx.next.should.not.have.been.called
      })
    })
  })

  describe('getFileForSubmissionFromClsi', function () {
    beforeEach(function (ctx) {
      ctx.submission_id = 'sub-1234'
      ctx.clsiServerId = 'clsi-server-1'
      ctx.file = 'output.pdf'
      ctx.req.params = {
        submissionId: ctx.submission_id,
        build_id: ctx.build_id,
        file: ctx.file,
      }
      ctx.req.query = { clsiserverid: ctx.clsiServerId }
    })

    describe('proxy to CLSI with correct URL', function () {
      beforeEach(async function (ctx) {
        await ctx.CompileController.getFileForSubmissionFromClsi(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should proxy to CLSI with correct URL', function (ctx) {
        const expectedUrl = `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.submission_id}/build/${ctx.build_id}/output/${ctx.file}?clsiserverid=${ctx.clsiServerId}`
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          expectedUrl
        )
      })
    })
  })

  describe('proxySyncCode', function () {
    let file, line, column, imageName, editorId, buildId, clsiServerId

    beforeEach(async function (ctx) {
      ctx.req.params = { Project_id: ctx.projectId }
      clsiServerId = 'clsi-1'
      file = 'main.tex'
      line = String(Date.now())
      column = String(Date.now() + 1)
      editorId = '172977cb-361e-4854-a4dc-a71cf11512e5'
      buildId = '195b4a3f9e7-03e5be430a9e7796'
      ctx.req.query = {
        file,
        line,
        column,
        editorId,
        buildId,
        clsiserverid: clsiServerId,
      }

      imageName = 'foo/bar:tag-0'
      ctx.ProjectGetter.promises.getProject = sinon
        .stub()
        .resolves({ imageName })

      ctx.CompileController._proxyToClsi = sinon.stub().resolves()

      await ctx.CompileController.proxySyncCode(ctx.req, ctx.res, ctx.next)
    })

    it('should parse the parameters', function (ctx) {
      expect(ctx.CompileManager.promises.syncTeX).to.have.been.calledWith(
        ctx.projectId,
        ctx.user_id,
        {
          direction: 'code',
          compileFromClsiCache: true,
          validatedOptions: {
            file,
            line,
            column,
            editorId,
            buildId,
          },
          clsiServerId,
        }
      )
    })

    it('should reject a buildId that does not match the hex-hyphen-hex shape', async function (ctx) {
      ctx.req.query.buildId = 'not-a-valid-build-id'
      ctx.next = sinon.stub()
      await ctx.CompileController.proxySyncCode(ctx.req, ctx.res, ctx.next)
      ctx.next.should.have.been.calledWithMatch({
        name: 'InvalidRequestError',
        zodError: asZodError({
          origin: 'string',
          code: 'invalid_format',
          format: 'regex',
          pattern: '/^[0-9a-f]+-[0-9a-f]+$/',
          path: ['query', 'buildId'],
          message: 'invalid buildId',
        }),
      })
      ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
    })

    describe('when the schema is in log-only mode', function () {
      beforeEach(function () {
        setReqValidationModeForTests('log')
      })

      afterEach(function () {
        setReqValidationModeForTests(null)
      })

      it('should still reject a non-numeric line via the manual guard', async function (ctx) {
        ctx.req.query.line = 'not-a-number'
        ctx.next = sinon.stub()
        await ctx.CompileController.proxySyncCode(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          message: 'invalid line parameter',
        })
        ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
      })

      it('should still reject a non-numeric column via the manual guard', async function (ctx) {
        ctx.req.query.column = 'not-a-number'
        ctx.next = sinon.stub()
        await ctx.CompileController.proxySyncCode(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          message: 'invalid column parameter',
        })
        ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
      })
    })
  })

  describe('proxySyncPdf', function () {
    let page, h, v, imageName, editorId, buildId, clsiServerId

    beforeEach(async function (ctx) {
      ctx.req.params = { Project_id: ctx.projectId }
      clsiServerId = 'clsi-1'
      page = String(Date.now())
      h = String(Math.random())
      v = String(Math.random())
      editorId = '172977cb-361e-4854-a4dc-a71cf11512e5'
      buildId = '195b4a3f9e7-03e5be430a9e7796'
      ctx.req.query = {
        page,
        h,
        v,
        editorId,
        buildId,
        clsiserverid: clsiServerId,
      }

      imageName = 'foo/bar:tag-1'
      ctx.ProjectGetter.promises.getProject = sinon
        .stub()
        .resolves({ imageName })

      ctx.CompileController._proxyToClsi = sinon.stub()

      await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
    })

    it('should parse the parameters', function (ctx) {
      expect(ctx.CompileManager.promises.syncTeX).to.have.been.calledWith(
        ctx.projectId,
        ctx.user_id,
        {
          direction: 'pdf',
          compileFromClsiCache: true,
          validatedOptions: {
            page,
            h,
            v,
            editorId,
            buildId,
          },
          clsiServerId,
        }
      )
    })

    it('should reject a buildId that does not match the hex-hyphen-hex shape', async function (ctx) {
      ctx.req.query.buildId = 'not-a-valid-build-id'
      ctx.next = sinon.stub()
      await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
      ctx.next.should.have.been.calledWithMatch({
        name: 'InvalidRequestError',
        zodError: asZodError({
          origin: 'string',
          code: 'invalid_format',
          format: 'regex',
          pattern: '/^[0-9a-f]+-[0-9a-f]+$/',
          path: ['query', 'buildId'],
          message: 'invalid buildId',
        }),
      })
      ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
    })

    it('should accept integer h and v values with no fractional part', async function (ctx) {
      ctx.req.query.h = '5'
      ctx.req.query.v = '-5'
      ctx.next = sinon.stub()
      await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
      ctx.next.should.not.have.been.called
      ctx.CompileManager.promises.syncTeX.should.have.been.calledWith(
        ctx.projectId,
        ctx.user_id,
        sinon.match({
          validatedOptions: sinon.match({ h: '5', v: '-5' }),
        })
      )
    })

    it('should reject a non-numeric h value', async function (ctx) {
      ctx.req.query.h = 'not-a-number'
      ctx.next = sinon.stub()
      await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
      ctx.next.should.have.been.calledWithMatch({
        name: 'InvalidRequestError',
        zodError: asZodError({
          origin: 'string',
          code: 'invalid_format',
          format: 'regex',
          pattern: '/^-?\\d+(\\.\\d+)?$/',
          path: ['query', 'h'],
          message: 'Invalid string: must match pattern /^-?\\d+(\\.\\d+)?$/',
        }),
      })
      ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
    })

    it('should reject a non-numeric v value', async function (ctx) {
      ctx.req.query.v = 'not-a-number'
      ctx.next = sinon.stub()
      await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
      ctx.next.should.have.been.calledWithMatch({
        name: 'InvalidRequestError',
        zodError: asZodError({
          origin: 'string',
          code: 'invalid_format',
          format: 'regex',
          pattern: '/^-?\\d+(\\.\\d+)?$/',
          path: ['query', 'v'],
          message: 'Invalid string: must match pattern /^-?\\d+(\\.\\d+)?$/',
        }),
      })
      ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
    })

    describe('when the schema is in log-only mode', function () {
      beforeEach(function () {
        setReqValidationModeForTests('log')
      })

      afterEach(function () {
        setReqValidationModeForTests(null)
      })

      it('should still reject a non-numeric page via the manual guard', async function (ctx) {
        ctx.req.query.page = 'not-a-number'
        ctx.next = sinon.stub()
        await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          message: 'invalid page parameter',
        })
        ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
      })

      it('should still reject a non-numeric h via the manual guard', async function (ctx) {
        ctx.req.query.h = 'not-a-number'
        ctx.next = sinon.stub()
        await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          message: 'invalid h parameter',
        })
        ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
      })

      it('should still reject a non-numeric v via the manual guard', async function (ctx) {
        ctx.req.query.v = 'not-a-number'
        ctx.next = sinon.stub()
        await ctx.CompileController.proxySyncPdf(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          message: 'invalid v parameter',
        })
        ctx.CompileManager.promises.syncTeX.should.have.been.calledOnce
      })
    })
  })

  describe('getFileFromClsi', function () {
    beforeEach(function (ctx) {
      ctx.clsiServerId = 'clsi-server-1'
      ctx.req.params = {
        Project_id: ctx.projectId,
        build_id: ctx.build_id,
        file: 'output.blg',
      }
      ctx.req.query = { clsiserverid: ctx.clsiServerId }
      ctx.req.session = {}
      ctx.req.method = 'GET'
    })

    describe('when the output.blg exists', function () {
      beforeEach(async function (ctx) {
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should open a request to the CLSI download host with compile limits', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.blg?clsiserverid=${ctx.clsiServerId}`
        )
      })

      it('should pass the response stream on to the client', function (ctx) {
        ctx.pipeline.should.have.been.calledWith(ctx.clsiStream, ctx.res)
      })
    })

    describe('when the output.blg traverses up', function () {
      beforeEach(async function (ctx) {
        ctx.req.params.file = '../output.blg'
        ctx.next = sinon.stub()
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should reject the request', function (ctx) {
        ctx.next.should.have.been.calledWithMatch({
          name: 'InvalidParamsError',
          zodError: asZodError({
            code: 'custom',
            path: ['params', 'file'],
            message: 'path traversal detected',
          }),
        })
      })

      it('should not open a request to CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
      })
    })

    describe('when the buildId traverses up', function () {
      beforeEach(async function (ctx) {
        ctx.req.params.build_id = '../..'
        ctx.next = sinon.stub()
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should reject the request', function (ctx) {
        ctx.next.should.have.been.calledWithMatch({
          name: 'InvalidParamsError',
          zodError: asZodError({
            origin: 'string',
            code: 'invalid_format',
            format: 'regex',
            pattern: '/^[0-9a-f]+-[0-9a-f]+$/',
            path: ['params', 'build_id'],
            message: 'invalid buildId',
          }),
        })
      })

      it('should not open a request to CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
      })
    })

    describe('when the output.blg does not exist', function () {
      beforeEach(async function (ctx) {
        ctx.editorId = '0e546f78-928e-4e8a-b5ea-3136ccf1dc53'
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          editorId: ctx.editorId,
        }
        ctx.clsiURL = `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.blg?clsiserverid=${ctx.clsiServerId}`
        ctx.fetchUtils.fetchStreamWithResponse.rejects(
          new RequestFailedError(
            ctx.clsiURL,
            { method: 'GET' },
            { status: 404 }
          )
        )
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should open a request to the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          ctx.clsiURL
        )
      })

      it('should fallback to clsi-cache', function (ctx) {
        ctx.ClsiCacheController._downloadFromCacheWithParams.should.have.been.calledWith(
          ctx.req,
          ctx.res,
          ctx.projectId,
          `${ctx.editorId}-${ctx.build_id}`,
          'output.blg'
        )
      })
    })

    describe('when the output.stderr does not exist', function () {
      beforeEach(async function (ctx) {
        ctx.req.params.file = 'output.stderr'
        ctx.editorId = '0e546f78-928e-4e8a-b5ea-3136ccf1dc53'
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          editorId: ctx.editorId,
        }
        ctx.clsiURL = `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/user/${ctx.user_id}/build/${ctx.build_id}/output/output.stderr?clsiserverid=${ctx.clsiServerId}`
        ctx.fetchUtils.fetchStreamWithResponse.rejects(
          new RequestFailedError(
            ctx.clsiURL,
            { method: 'GET' },
            { status: 404 }
          )
        )
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should open a request to the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
          ctx.clsiURL
        )
      })

      it('should not fallback to clsi-cache', function (ctx) {
        ctx.ClsiCacheController._downloadFromCacheWithParams.should.not.have
          .been.called
        expect(ctx.res.statusCode).to.equal(404)
      })
    })

    describe('with a compileGroup query param', function () {
      beforeEach(async function (ctx) {
        // buildFileList (see file-list.ts) always appends this to every
        // per-file download link it builds
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          compileGroup: 'priority',
        }
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should not reject the request', function (ctx) {
        ctx.next.should.not.have.been.called
      })

      it('should proxy to the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.called
      })
    })

    describe('with an enable_pdf_caching query param', function () {
      beforeEach(async function (ctx) {
        // output-files.ts appends this to per-file download links whenever
        // pdf caching is enabled.
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          enable_pdf_caching: 'true',
        }
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
      })

      it('should not reject the request', function (ctx) {
        ctx.next.should.not.have.been.called
      })

      it('should proxy to the CLSI', function (ctx) {
        ctx.fetchUtils.fetchStreamWithResponse.should.have.been.called
      })
    })

    describe('with an invalid enable_pdf_caching query param', function () {
      beforeEach(function (ctx) {
        ctx.req.query = {
          clsiserverid: ctx.clsiServerId,
          enable_pdf_caching: 'notabool',
        }
        ctx.next = sinon.stub()
      })

      it('should reject the request', async function (ctx) {
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
        ctx.next.should.have.been.calledWithMatch({
          name: 'InvalidRequestError',
          zodError: asZodError({
            code: 'invalid_value',
            expected: 'stringbool',
            values: [
              'true',
              '1',
              'yes',
              'on',
              'y',
              'enabled',
              'false',
              '0',
              'no',
              'off',
              'n',
              'disabled',
            ],
            path: ['query', 'enable_pdf_caching'],
            message:
              'Invalid option: expected one of "true"|"1"|"yes"|"on"|"y"|"enabled"|"false"|"0"|"no"|"off"|"n"|"disabled"',
          }),
        })
      })

      it('should not open a request to CLSI', async function (ctx) {
        await ctx.CompileController.getFileFromClsi(ctx.req, ctx.res, ctx.next)
        ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
      })
    })
  })

  describe('deleteAuxFiles', function () {
    beforeEach(async function (ctx) {
      ctx.CompileManager.promises.deleteAuxFiles = sinon.stub().resolves()
      ctx.req.params = { Project_id: ctx.projectId }
      ctx.req.query = { clsiserverid: 'node-1' }
      ctx.res.sendStatus = sinon.stub()
      await ctx.CompileController.deleteAuxFiles(ctx.req, ctx.res, ctx.next)
    })

    it('should proxy to the CLSI', function (ctx) {
      ctx.CompileManager.promises.deleteAuxFiles
        .calledWith(ctx.projectId, ctx.user_id, 'node-1')
        .should.equal(true)
    })

    it('should return a 200', function (ctx) {
      ctx.res.sendStatus.calledWith(200).should.equal(true)
    })
  })

  describe('compileAndDownloadPdf', function () {
    const clsiServerId = 'server-1'

    beforeEach(function (ctx) {
      ctx.req = {
        params: {
          project_id: ctx.projectId,
        },
        method: 'GET',
      }
      ctx.CompileManager.promises.compile.resolves({
        status: 'success',
        outputFiles: [{ path: 'output.pdf' }],
        clsiServerId,
        buildId: ctx.build_id,
      })
      ctx.res = {
        send: () => {},
        sendStatus: sinon.stub(),
        writeHead: sinon.stub(),
        setHeader: sinon.stub(),
        setTimeout: sinon.stub(),
        headersSent: false,
      }
    })

    it('should call compile in the compile manager', async function (ctx) {
      await ctx.CompileController.compileAndDownloadPdf(ctx.req, ctx.res)
      ctx.CompileManager.promises.compile
        .calledWith(ctx.projectId)
        .should.equal(true)
    })

    it('should proxy the PDF from the CLSI with the correct URL', async function (ctx) {
      await ctx.CompileController.compileAndDownloadPdf(ctx.req, ctx.res)
      ctx.fetchUtils.fetchStreamWithResponse.should.have.been.calledWith(
        `${ctx.settings.apis.clsi.downloadHost}/project/${ctx.projectId}/build/${ctx.build_id}/output/output.pdf?clsiserverid=${clsiServerId}`
      )
    })

    it('should not download anything on compilation failures', async function (ctx) {
      ctx.CompileManager.promises.compile.rejects(new Error('failed'))
      await ctx.CompileController.compileAndDownloadPdf(
        ctx.req,
        ctx.res,
        ctx.next
      )
      ctx.res.sendStatus.should.have.been.calledWith(500)
      ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
    })

    it('should not download anything on missing pdf', async function (ctx) {
      ctx.CompileManager.promises.compile.resolves({
        status: 'success',
        outputFiles: [],
        clsiServerId,
        buildId: ctx.build_id,
      })
      await ctx.CompileController.compileAndDownloadPdf(ctx.req, ctx.res)
      ctx.res.sendStatus.should.have.been.calledWith(500)
      ctx.fetchUtils.fetchStreamWithResponse.should.not.have.been.called
    })
  })

  describe('wordCount', function () {
    beforeEach(async function (ctx) {
      ctx.CompileManager.promises.wordCount = sinon
        .stub()
        .resolves({ content: 'body' })
      ctx.req.params = { Project_id: ctx.projectId }
      ctx.req.query = { clsiserverid: 'node-42' }
      ctx.res.json = sinon.stub()
      ctx.res.contentType = sinon.stub()
      await ctx.CompileController.wordCount(ctx.req, ctx.res, ctx.next)
    })

    it('should proxy to the CLSI', function (ctx) {
      ctx.CompileManager.promises.wordCount
        .calledWith(ctx.projectId, ctx.user_id, false, 'node-42')
        .should.equal(true)
    })

    it('should return a 200 and body', function (ctx) {
      ctx.res.json.calledWith({ content: 'body' }).should.equal(true)
    })
  })
})
