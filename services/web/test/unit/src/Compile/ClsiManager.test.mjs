import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setTimeout } from 'node:timers/promises'
import sinon from 'sinon'
import tk from 'timekeeper'
import { RequestFailedError } from '@overleaf/fetch-utils'
import Errors from '../../../../app/src/Features/Errors/Errors.js'
import _ from 'lodash'

const FILESTORE_URL = 'http://filestore.example.com'
const CLSI_HOST = 'clsi.example.com'
const MODULE_PATH = '../../../../app/src/Features/Compile/ClsiManager.mjs'

const GLOBAL_BLOB_HASH = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

describe('ClsiManager', function () {
  beforeEach(async function (ctx) {
    tk.freeze(Date.now())

    ctx.user_id = 'user-id'
    ctx.docs = {
      '/main.tex': {
        name: 'main.tex',
        _id: 'mock-doc-id-1',
        lines: ['Hello', 'world'],
      },
      '/chapters/chapter1.tex': {
        name: 'chapter1.tex',
        _id: 'mock-doc-id-2',
        lines: ['Chapter 1'],
      },
    }
    ctx.files = {
      '/images/frog.png': {
        name: 'frog.png',
        _id: 'mock-file-id-1',
        created: new Date(),
        hash: GLOBAL_BLOB_HASH,
      },
      '/images/image.png': {
        name: 'image.png',
        _id: 'mock-file-id-2',
        created: new Date(),
        hash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      },
      '/images/no-hash.png': {
        name: 'no-hash.png',
        _id: 'mock-file-id-3',
        created: new Date(),
      },
    }
    ctx.project = {
      _id: 'project-id',
      compiler: 'latex',
      rootDoc_id: 'mock-doc-id-1',
      imageName: 'mock-image-name',
      overleaf: { history: { id: 42 } },
      rootFolder: [
        {
          docs: [],
          files: [],
          folders: [],
        },
      ],
    }
    ctx.clsiCookieKey = 'clsiserver'
    ctx.clsiServerId = 'clsi-server-id'
    ctx.newClsiServerId = 'newserver'
    ctx.rawOutputFiles = {}
    ctx.responseBody = {
      compile: {
        status: 'success',
        stats: {
          isInitialCompile: 1,
          restoredClsiCache: 1,
        },
        timings: { compileE2E: 1337 },
        outputFiles: [
          {
            path: 'output.pdf',
            size: 42,
            url: 'http://localhost:3013/snip/output.pdf',
          },
        ],
      },
    }
    ctx.response = {
      ok: true,
      status: 200,
      headers: {},
    }

    ctx.FetchUtils = {
      fetchString: sinon
        .stub()
        .callsFake(() => Promise.resolve(JSON.stringify(ctx.responseBody))),
      fetchStringWithResponse: sinon.stub().callsFake(() =>
        Promise.resolve({
          body: JSON.stringify(ctx.responseBody),
          response: ctx.response,
        })
      ),
      fetchStream: sinon.stub(),
      fetchJson: sinon.stub(),
      RequestFailedError,
    }
    ctx.ClsiCookieManager = {
      promises: {
        clearServerId: sinon.stub().resolves(),
        getServerId: sinon.stub().resolves('clsi-server-id'),
        setServerId: sinon.stub().resolves(),
      },
    }
    ctx.NewBackendClsiCookieManager = {
      promises: {
        clearServerId: sinon.stub().resolves(),
        getServerId: sinon.stub().resolves('clsi-server-id'),
        setServerId: sinon.stub().resolves(),
      },
    }
    ctx.ClsiStateManager = {
      computeHash: sinon.stub().returns('01234567890abcdef'),
    }
    ctx.ClsiFormatChecker = {
      checkRecoursesForProblems: sinon.stub().returns(),
    }
    ctx.Project = {}
    ctx.ProjectEntityHandler = {
      getAllDocPathsFromProject: sinon.stub(),
      promises: {
        getAllDocs: sinon.stub().resolves(ctx.docs),
        getAllFiles: sinon.stub().resolves(ctx.files),
      },
    }
    ctx.ProjectGetter = {
      promises: {
        findById: sinon.stub().resolves(ctx.project),
        getProject: sinon.stub().callsFake((projectId, projection) => {
          const result = { _id: ctx.project._id }
          for (const [field, v] of Object.entries(projection)) {
            if (v) {
              _.set(result, field, _.get(ctx.project, field))
            } else {
              _.unset(result, field)
            }
          }
          return result
        }),
      },
    }
    ctx.DocumentUpdaterHandler = {
      promises: {
        clearProjectState: sinon.stub().resolves(),
        flushProjectToMongo: sinon.stub().resolves(),
        getProjectDocsIfMatch: sinon.stub().resolves(),
      },
    }
    ctx.timers = []
    ctx.Metrics = {
      Timer: class Metrics {
        constructor(...args) {
          ctx.timers.push(args)
          this.done = sinon.stub()
        }
      },
      inc: sinon.stub(),
      count: sinon.stub(),
      histogram: sinon.stub(),
    }
    ctx.Settings = {
      apis: {
        filestore: {
          url: FILESTORE_URL,
          secret: 'secret',
        },
        clsi: {
          url: `http://${CLSI_HOST}`,
          submissionCompileBackendClass: 'free',
          standardCompileBackendClass: 'free',
          priorityCompileBackendClass: 'premium',
        },
        clsi_new: {
          backendGroupName: 'new',
          doubleCompileFree: {
            sample: 100,
            backendClass: 'n4',
          },
          doubleCompilePremium: {
            sample: 100,
            backendClass: 'n4d',
          },
        },
      },
      enablePdfCaching: true,
      enableCheckpointCompiles: true,
      clsiCookie: { key: 'clsiserver' },
      safeCompilers: ['pdflatex', 'latex', 'xelatex', 'lualatex', 'typst'],
      defaultLatexCompiler: 'pdflatex',
      allowedImageNames: [
        { imageName: 'mock-image-name', hasCheckpointing: true },
        { imageName: 'mock-image-name-no-checkpointing' },
      ],
      // Fork regression fixture: the deployment default used by the
      // stale-image fallback test below.
      currentImageName: 'quay.io/sharelatex/mock-image-name-no-checkpointing',
    }
    ctx.ClsiCacheHandler = {
      clearCache: sinon.stub().resolves(),
    }
    ctx.HistoryManager = {
      promises: {
        flushProject: sinon.stub().resolves(),
        getLatestHistoryWithHistoryId: sinon.stub().resolves({
          chunk: {
            history: { snapshot: { files: {} }, changes: [] },
            startVersion: 0,
          },
        }),
        getChangesWithHistoryId: sinon
          .stub()
          .resolves({ changes: [], hasMore: false }),
      },
      getFilestoreBlobURL: sinon.stub().callsFake((historyId, hash) => {
        if (hash === GLOBAL_BLOB_HASH) {
          return `${FILESTORE_URL}/history/global/hash/${hash}`
        }
        return `${FILESTORE_URL}/history/project/${historyId}/hash/${hash}`
      }),
    }
    ctx.SplitTestHandler = {
      getPercentile: sinon.stub().returns(42),
    }
    ctx.AnalyticsManager = {
      recordEventForUserInBackground: sinon.stub(),
    }

    ctx.redis = {
      auth() {},
      del: sinon.stub(),
      get: sinon.stub(),
      setex: sinon.stub().resolves(),
    }
    vi.doMock('../../../../app/src/infrastructure/RedisWrapper', () => ({
      default: (ctx.RedisWrapper = {
        client: () => ctx.redis,
      }),
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.Settings,
    }))

    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestHandler',
      () => ({
        default: ctx.SplitTestHandler,
      })
    )

    vi.doMock('../../../../app/src/models/Project', () => ({
      Project: ctx.Project,
    }))

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectEntityHandler',
      () => ({
        default: ctx.ProjectEntityHandler,
      })
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    vi.doMock(
      '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler',
      () => ({
        default: ctx.DocumentUpdaterHandler,
      })
    )

    ctx.getClsiServerIdFromResponse = sinon
      .stub()
      .onFirstCall()
      .returns(`${ctx.newClsiServerId}1`)
      .onSecondCall()
      .returns(`${ctx.newClsiServerId}2`)
      .onThirdCall()
      .returns(`${ctx.newClsiServerId}3`)

    vi.doMock('../../../../app/src/Features/Compile/ClsiCookieManager', () => ({
      default: backendGroup =>
        backendGroup === 'new'
          ? ctx.NewBackendClsiCookieManager
          : ctx.ClsiCookieManager,
      getClsiServerIdFromResponse: ctx.getClsiServerIdFromResponse,
    }))

    vi.doMock('../../../../app/src/Features/Compile/ClsiStateManager', () => ({
      default: ctx.ClsiStateManager,
    }))

    vi.doMock('../../../../app/src/Features/Compile/ClsiCacheHandler', () => ({
      default: ctx.ClsiCacheHandler,
    }))

    vi.doMock('@overleaf/fetch-utils', () => ctx.FetchUtils)

    vi.doMock('../../../../app/src/Features/Compile/ClsiFormatChecker', () => ({
      default: ctx.ClsiFormatChecker,
    }))

    vi.doMock('@overleaf/metrics', () => ({
      default: ctx.Metrics,
    }))

    vi.doMock('../../../../app/src/Features/History/HistoryManager', () => ({
      default: ctx.HistoryManager,
    }))

    // Re-export the real Errors module so instanceof checks in ClsiManager use
    // the same class instances as this test.
    vi.doMock('../../../../app/src/Features/Errors/Errors.js', () => ({
      default: Errors,
    }))

    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager',
      () => ({
        default: ctx.AnalyticsManager,
      })
    )

    ctx.ClsiManager = (await import(MODULE_PATH)).default
  })

  afterAll(function () {
    tk.reset()
  })

  describe('sendRequest', function () {
    describe('with a successful compile', function () {
      const buildId = '18fbe9e7564-30dcb2f71250c690'

      beforeEach(async function (ctx) {
        ctx.outputFiles = [
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.pdf`,
            path: 'output.pdf',
            type: 'pdf',
            build: buildId,
          },
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.log`,
            path: 'output.log',
            type: 'log',
            build: buildId,
          },
        ]
        ctx.responseBody.compile.outputFiles = ctx.outputFiles.map(
          outputFile => ({
            ...outputFile,
            url: `http://${CLSI_HOST}${outputFile.url}`,
          })
        )
        ctx.responseBody.compile.buildId = buildId
        ctx.timeout = 100
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
            timeout: ctx.timeout,
          }
        )
      })

      it('should send the request to the CLSI', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard'
          ),
          {
            method: 'POST',
            json: sinon.match({
              compile: {
                options: {
                  compiler: ctx.project.compiler,
                  imageName: ctx.project.imageName,
                  timeout: ctx.timeout,
                  draft: false,
                  compileGroup: 'standard',
                  metricsMethod: 'standard',
                  stopOnFirstError: false,
                  syncType: undefined,
                },
                rootResourcePath: 'main.tex',
                resources: _makeResources(ctx.project, ctx.docs, ctx.files),
              },
            }),
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Cookie: `${ctx.clsiCookieKey}=${ctx.clsiServerId}`,
              'X-Persisted-CLSI-Server-Id': ctx.clsiServerId,
            },
            signal: sinon.match.instanceOf(AbortSignal),
          }
        )
      })

      it('should get the project with the required fields', function (ctx) {
        ctx.ProjectGetter.promises.getProject.should.have.been.calledWith(
          ctx.project._id,
          {
            compiler: 1,
            rootDoc_id: 1,
            imageName: 1,
            rootFolder: 1,
            'overleaf.history.id': 1,
          }
        )
      })

      it('should flush the project to the database', function (ctx) {
        ctx.DocumentUpdaterHandler.promises.flushProjectToMongo.should.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should get all the docs', function (ctx) {
        ctx.ProjectEntityHandler.promises.getAllDocs.should.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should get all the files', function (ctx) {
        ctx.ProjectEntityHandler.promises.getAllFiles.should.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should return the status and output files', function (ctx) {
        expect(ctx.result.status).to.equal('success')
        expect(ctx.result.outputFiles.map(f => f.path)).to.have.members(
          ctx.outputFiles.map(f => f.path)
        )
      })

      it('should return the buildId', function (ctx) {
        expect(ctx.result.buildId).to.equal(buildId)
      })

      it('should persist the cookie from the response', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.setServerId
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'free',
          `${ctx.newClsiServerId}1`
        )
      })
    })

    describe('with the project prefetched', function () {
      const buildId = '18fbe9e7564-30dcb2f71250c690'

      beforeEach(async function (ctx) {
        ctx.outputFiles = [
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.pdf`,
            path: 'output.pdf',
            type: 'pdf',
            build: buildId,
          },
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.log`,
            path: 'output.log',
            type: 'log',
            build: buildId,
          },
        ]
        ctx.responseBody.compile.outputFiles = ctx.outputFiles.map(
          outputFile => ({
            ...outputFile,
            url: `http://${CLSI_HOST}${outputFile.url}`,
          })
        )
        ctx.responseBody.compile.buildId = buildId
        ctx.timeout = 100
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          ctx.project,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
            timeout: ctx.timeout,
          }
        )
      })

      it('should send the request to the CLSI', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard'
          ),
          {
            method: 'POST',
            json: sinon.match({
              compile: {
                options: {
                  compiler: ctx.project.compiler,
                  imageName: ctx.project.imageName,
                  timeout: ctx.timeout,
                  draft: false,
                  compileGroup: 'standard',
                  metricsMethod: 'standard',
                  stopOnFirstError: false,
                  syncType: undefined,
                },
                rootResourcePath: 'main.tex',
                resources: _makeResources(ctx.project, ctx.docs, ctx.files),
              },
            }),
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Cookie: `${ctx.clsiCookieKey}=${ctx.clsiServerId}`,
              'X-Persisted-CLSI-Server-Id': ctx.clsiServerId,
            },
            signal: sinon.match.instanceOf(AbortSignal),
          }
        )
      })

      it('should get the project with the required fields', function (ctx) {
        ctx.ProjectGetter.promises.getProject.should.not.have.been.called
      })
    })

    describe('with a Typst project', function () {
      beforeEach(function (ctx) {
        ctx.project.compiler = 'typst'
        ctx.Settings.apis.clsi_typst = {
          url: 'http://typst.example.com',
          downloadHost: 'http://typst-download.example.com',
        }
      })

      it('should send the compile request to the Typst CLSI service', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
            timeout: 100,
          }
        )

        const [url] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(url.host).to.equal('typst.example.com')
        expect(url.pathname).to.equal(
          `/project/${ctx.project._id}/user/${ctx.user_id}/compile`
        )
      })
    })

    describe('with compile from history', function () {
      const buildId = '18fbe9e7564-30dcb2f71250c690'

      function makeLockedError() {
        return new RequestFailedError(
          'http://project-history/project/x/flush',
          { method: 'POST' },
          { status: 423 },
          '{"message":"redis lock is taken"}'
        )
      }

      function makeResyncPendingError() {
        return new RequestFailedError(
          'http://project-history/project/x/flush',
          { method: 'POST' },
          { status: 422 }
        )
      }

      function sendHistoryRequest(ctx, options = {}) {
        return ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
            timeout: 100,
            compileFromHistory: true,
            incrementalCompilesEnabled: true,
            rootResourcePath: 'main.tex',
            ...options,
          }
        )
      }

      beforeEach(function (ctx) {
        ctx.outputFiles = [
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.pdf`,
            path: 'output.pdf',
            type: 'pdf',
            build: buildId,
          },
          {
            url: `/project/${ctx.project_id}/user/${ctx.user_id}/build/${buildId}/output/output.log`,
            path: 'output.log',
            type: 'log',
            build: buildId,
          },
        ]
        ctx.responseBody.compile.outputFiles = ctx.outputFiles.map(
          outputFile => ({
            ...outputFile,
            url: `http://${CLSI_HOST}${outputFile.url}`,
          })
        )
        ctx.responseBody.compile.buildId = buildId

        // stubs for the legacy compile fallback path
        const doc = ctx.docs['/main.tex']
        ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch.resolves([
          { _id: doc._id, lines: doc.lines, v: 123 },
        ])
        ctx.ProjectEntityHandler.getAllDocPathsFromProject.returns({
          'mock-doc-id-1': 'main.tex',
        })
      })

      describe('for a caller that does not ask for async', function () {
        beforeEach(function (ctx) {
          const outputFiles = ctx.responseBody.compile.outputFiles
          ctx.responseBody.compile = {
            status: 'pending',
            buildId,
            outputFiles: [],
            baseHistoryVersion: 42,
            stateVersion: 0,
          }
          ctx.FetchUtils.fetchJson
            .onFirstCall()
            .resolves({ status: 'pending', stateVersion: 1 })
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .resolves({ status: 'success', outputFiles, first: true })
        })

        it('should ask clsi for an async compile', async function (ctx) {
          await sendHistoryRequest(ctx)
          const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
          expect(opts.json.compile.options.async).to.equal(true)
        })

        it('should wait for the build until it is done', async function (ctx) {
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', buildId, first: true })
          expect(result.outputFiles.map(file => file.url)).to.deep.equal(
            ctx.outputFiles.map(file => file.url)
          )
          const [url] = ctx.FetchUtils.fetchJson.secondCall.args
          expect(url.pathname).to.equal(
            `/project/${ctx.project._id}/user/${ctx.user_id}/build/${buildId}/wait-for-compile`
          )
          expect(url.searchParams.get('stateVersion')).to.equal('1')
        })

        it('should compile again on another clsi when the build is unavailable', async function (ctx) {
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .resolves({ status: 'unavailable' })
          ctx.FetchUtils.fetchJson
            .onThirdCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', first: true })
          expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been
            .calledTwice
          const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
          expect(opts.json.compile.options.syncType).to.equal('history-full')
          expect(ctx.ClsiCookieManager.promises.clearServerId).to.have.been
            .calledOnce
        })

        it('should compile again on another clsi when the build expired', async function (ctx) {
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .resolves({ status: 'expired' })
          ctx.FetchUtils.fetchJson
            .onThirdCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', first: true })
          expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been
            .calledTwice
          expect(ctx.ClsiCookieManager.promises.clearServerId).to.have.been
            .calledOnce
        })

        it('should compile again on another clsi when the build expired within the compile request', async function (ctx) {
          ctx.FetchUtils.fetchStringWithResponse.onFirstCall().resolves({
            body: JSON.stringify({ compile: { status: 'expired' } }),
            response: ctx.response,
          })
          ctx.FetchUtils.fetchJson
            .onFirstCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', first: true })
          expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been
            .calledTwice
          expect(ctx.ClsiCookieManager.promises.clearServerId).to.have.been
            .calledOnce
        })

        it('should sync from the version that the other clsi asks for', async function (ctx) {
          // the version the pending build was of, as web persisted it
          ctx.redis.get.resolves('42')
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .resolves({ status: 'expired' })
          // the other clsi restored version 40, e.g. from clsi-cache
          ctx.FetchUtils.fetchStringWithResponse.onSecondCall().rejects(
            new RequestFailedError(
              'http://clsi.example.com',
              { method: 'POST' },
              { status: 409, headers: { raw: () => ({}) } },
              JSON.stringify({
                compile: { status: 'missing-updates', baseHistoryVersion: 40 },
              })
            )
          )
          ctx.FetchUtils.fetchJson
            .onThirdCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', first: true })
          expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been
            .calledThrice
          const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
          expect(opts.json.compile.options.syncType).to.equal(
            'history-incremental'
          )
          expect(opts.json.compile.baseHistoryVersion).to.equal(40)
        })

        it('should give the retry after missing updates a build of its own', async function (ctx) {
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .resolves({ status: 'expired' })
          // the build that failed to sync saved its answer for its joiners
          ctx.FetchUtils.fetchStringWithResponse.onSecondCall().rejects(
            new RequestFailedError(
              'http://clsi.example.com',
              { method: 'POST' },
              { status: 409, headers: { raw: () => ({}) } },
              JSON.stringify({
                compile: { status: 'missing-updates', baseHistoryVersion: 40 },
              })
            )
          )
          ctx.FetchUtils.fetchJson
            .onThirdCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          await sendHistoryRequest(ctx, { buildId })
          const buildIds = ctx.FetchUtils.fetchStringWithResponse
            .getCalls()
            .map(call => call.args[1].json.compile.options.buildId)
          // the same build, on another clsi
          expect(buildIds.slice(0, 2)).to.deep.equal([buildId, buildId])
          expect(buildIds[2]).not.to.equal(buildId)
          expect(buildIds[2]).to.match(/^[0-9a-f]+-[0-9a-f]{16}$/)
        })

        it('should compile again on another clsi when the clsi of the build is gone', async function (ctx) {
          ctx.FetchUtils.fetchJson
            .onSecondCall()
            .rejects(
              new RequestFailedError(
                'http://clsi.example.com',
                { method: 'GET' },
                { status: 503, headers: { raw: () => ({}) } },
                ''
              )
            )
          ctx.FetchUtils.fetchJson
            .onThirdCall()
            .resolves({ status: 'success', outputFiles: [], first: true })
          const result = await sendHistoryRequest(ctx)
          expect(result).to.include({ status: 'success', first: true })
          expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been
            .calledTwice
          expect(ctx.ClsiCookieManager.promises.clearServerId).to.have.been
            .calledOnce
        })

        it('should stop waiting for the build once the compile is out of time', async function (ctx) {
          const outOfTime = new AbortController()
          const timeout = AbortSignal.timeout
          const stub = sinon.stub(AbortSignal, 'timeout').callsFake(ms =>
            // the time limit of a compile request
            ms === 12 * 60 * 1000 ? outOfTime.signal : timeout(ms)
          )
          let waits = 0
          ctx.FetchUtils.fetchJson.reset()
          ctx.FetchUtils.fetchJson.callsFake(async (url, { signal }) => {
            if (++waits === 3) {
              outOfTime.abort(new DOMException('timed out', 'TimeoutError'))
            }
            signal.throwIfAborted()
            if (waits > 10) throw new Error('kept waiting')
            return { status: 'pending', stateVersion: waits }
          })
          try {
            await expect(sendHistoryRequest(ctx)).to.be.rejected
          } finally {
            stub.restore()
          }
          expect(waits).to.equal(3)
        })

        it('should leave the build to an async caller', async function (ctx) {
          const result = await sendHistoryRequest(ctx, { async: true })
          expect(result).to.include({ status: 'pending', buildId })
          expect(ctx.FetchUtils.fetchJson).not.to.have.been.called
        })
      })

      describe('when the flush fails then succeeds', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.flushProject
            .onFirstCall()
            .rejects(makeLockedError())
            .onSecondCall()
            .resolves()
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should retry the flush', function (ctx) {
          expect(ctx.HistoryManager.promises.flushProject.callCount).to.equal(2)
        })

        it('should compile from history without downgrading', function (ctx) {
          expect(ctx.HistoryManager.promises.getLatestHistoryWithHistoryId).to
            .have.been.called
          expect(ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch).to
            .not.have.been.called
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when the flush fails on every attempt', function () {
        beforeEach(async function (ctx) {
          // any error is retried, not just a locked (423) response
          ctx.HistoryManager.promises.flushProject.rejects(new Error('boom'))
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should retry up to the maximum before giving up', function (ctx) {
          expect(ctx.HistoryManager.promises.flushProject.callCount).to.equal(3)
        })

        it('should fall back to a legacy compile', function (ctx) {
          expect(
            ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch
          ).to.have.been.calledWith(ctx.project._id)
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when getting the latest history fails once (full sync)', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.getLatestHistoryWithHistoryId
            .onFirstCall()
            .rejects(new Error('history-v1 unavailable'))
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should retry the chunk fetch once and succeed', function (ctx) {
          expect(
            ctx.HistoryManager.promises.getLatestHistoryWithHistoryId.callCount
          ).to.equal(2)
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when getting changes fails once (incremental sync)', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.getChangesWithHistoryId
            .onFirstCall()
            .rejects(new Error('history-v1 unavailable'))
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: 5 })
        })

        it('should retry the chunk fetch once and succeed', function (ctx) {
          expect(
            ctx.HistoryManager.promises.getChangesWithHistoryId.callCount
          ).to.equal(2)
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when getting the chunk fails on every attempt', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.getLatestHistoryWithHistoryId.rejects(
            new Error('history-v1 unavailable')
          )
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should retry up to the maximum before giving up', function (ctx) {
          expect(
            ctx.HistoryManager.promises.getLatestHistoryWithHistoryId.callCount
          ).to.equal(3)
        })

        it('should fall back to a legacy compile', function (ctx) {
          expect(
            ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch
          ).to.have.been.calledWith(ctx.project._id)
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when the flush reports a pending resync then succeeds', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.flushProject
            .onFirstCall()
            .rejects(makeResyncPendingError())
            .onSecondCall()
            .resolves()
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should compile from history without downgrading', function (ctx) {
          expect(ctx.HistoryManager.promises.flushProject.callCount).to.equal(2)
          expect(ctx.HistoryManager.promises.getLatestHistoryWithHistoryId).to
            .have.been.called
          expect(ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch).to
            .not.have.been.called
          expect(ctx.result.status).to.equal('success')
        })
      })

      describe('when the flush reports a pending resync', function () {
        beforeEach(async function (ctx) {
          ctx.HistoryManager.promises.flushProject.rejects(
            makeResyncPendingError()
          )
          ctx.result = await sendHistoryRequest(ctx, { baseHistoryVersion: -1 })
        })

        it('should retry the flush, the resync updates may arrive', function (ctx) {
          expect(ctx.HistoryManager.promises.flushProject.callCount).to.equal(3)
        })

        it('should fall back to a legacy compile', function (ctx) {
          expect(
            ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch
          ).to.have.been.calledWith(ctx.project._id)
          expect(ctx.result.status).to.equal('success')
        })

        it('should get the project with the legacy compile fields', function (ctx) {
          ctx.ProjectGetter.promises.getProject.should.have.been.calledWith(
            ctx.project._id,
            {
              compiler: 1,
              rootDoc_id: 1,
              imageName: 1,
              rootFolder: 1,
              'overleaf.history.id': 1,
            }
          )
        })
      })
    })

    describe('with ranges on the pdf and stats/timings details', function () {
      beforeEach(async function (ctx) {
        ctx.ranges = [{ start: 1, end: 42, hash: 'foo' }]
        ctx.startXRefTable = 123
        ctx.size = 456
        ctx.contentId = '123-321'
        ctx.outputFiles = [
          {
            url: `/project/${ctx.project._id}/user/${ctx.user_id}/build/1234-5678/output/output.pdf`,
            path: 'output.pdf',
            type: 'pdf',
            build: '1234-5678',
            contentId: ctx.contentId,
            ranges: ctx.ranges,
            startXRefTable: ctx.startXRefTable,
            size: ctx.size,
          },
          {
            url: `/project/${ctx.project._id}/user/${ctx.user_id}/build/1234-5678/output/output.log`,
            path: 'output.log',
            type: 'log',
            build: '1234-5678',
          },
        ]
        ctx.stats = { fooStat: 1 }
        ctx.timings = { barTiming: 2 }
        ctx.responseBody.compile.outputFiles = ctx.outputFiles.map(
          outputFile => ({
            ...outputFile,
            url: `http://${CLSI_HOST}${outputFile.url}`,
          })
        )
        ctx.responseBody.compile.stats = ctx.stats
        ctx.responseBody.compile.timings = ctx.timings
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should emit the caching details and stats/timings', function (ctx) {
        expect(ctx.result.status).to.equal('success')
        expect(ctx.result.clsiServerId).to.equal(`${ctx.newClsiServerId}1`)
        expect(ctx.result.validationError).to.be.undefined
        expect(ctx.result.stats).to.deep.equal(ctx.stats)
        expect(ctx.result.timings).to.deep.equal(ctx.timings)
        const outputPdf = ctx.result.outputFiles.find(
          f => f.path === 'output.pdf'
        )
        expect(outputPdf.ranges).to.deep.equal(ctx.ranges)
        expect(outputPdf.startXRefTable).to.equal(ctx.startXRefTable)
        expect(outputPdf.contentId).to.equal(ctx.contentId)
        expect(outputPdf.size).to.equal(ctx.size)
      })
    })

    describe('with the incremental compile option', function () {
      beforeEach(async function (ctx) {
        const doc = ctx.docs['/main.tex']
        ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch.resolves([
          { _id: doc._id, lines: doc.lines, v: 123 },
        ])
        ctx.ProjectEntityHandler.getAllDocPathsFromProject.returns({
          'mock-doc-id-1': 'main.tex',
        })
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            incrementalCompilesEnabled: true,
            compileBackendClass: 'free',
            compileGroup: 'priority',
            compileFromClsiCache: true,
            populateClsiCache: true,
            enablePdfCaching: true,
            pdfCachingMinChunkSize: 1337,
          }
        )
      })

      it('should get the project with the required fields', function (ctx) {
        ctx.ProjectGetter.promises.getProject.should.have.been.calledWith(
          ctx.project._id,
          {
            compiler: 1,
            rootDoc_id: 1,
            imageName: 1,
            rootFolder: 1,
            'overleaf.history.id': 1,
          }
        )
      })

      it('should not explicitly flush the project to the database', function (ctx) {
        ctx.DocumentUpdaterHandler.promises.flushProjectToMongo.should.not.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should get only the live docs from the docupdater with a background flush in docupdater', function (ctx) {
        ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch.should.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should not get any docs from mongo', function (ctx) {
        ctx.ProjectEntityHandler.promises.getAllDocs.should.not.have.been.calledWith(
          ctx.project._id
        )
      })

      it('should not get any of the files', function (ctx) {
        ctx.ProjectEntityHandler.promises.getAllFiles.should.not.have.been
          .called
      })

      it('should build up the CLSI request', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match(
            url =>
              url.hostname === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'priority'
          ),
          {
            method: 'POST',
            json: sinon.match({
              compile: {
                options: {
                  compiler: ctx.project.compiler,
                  timeout: 100,
                  imageName: ctx.project.imageName,
                  draft: false,
                  syncType: 'incremental',
                  syncState: '01234567890abcdef',
                  compileGroup: 'priority',
                  compileFromClsiCache: true,
                  populateClsiCache: true,
                  enablePdfCaching: true,
                  pdfCachingMinChunkSize: 1337,
                  metricsMethod: 'priority',
                  stopOnFirstError: false,
                },
                rootResourcePath: 'main.tex',
                resources: [
                  {
                    path: 'main.tex',
                    content: ctx.docs['/main.tex'].lines.join('\n'),
                  },
                ],
              },
            }),
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Cookie: `${ctx.clsiCookieKey}=${ctx.clsiServerId}`,
              'X-Persisted-CLSI-Server-Id': ctx.clsiServerId,
            },
            signal: sinon.match.instanceOf(AbortSignal),
          }
        )
      })
    })

    describe('when the root doc is set and not in the docupdater', function () {
      beforeEach(async function (ctx) {
        const doc = ctx.docs['/main.tex']
        ctx.DocumentUpdaterHandler.promises.getProjectDocsIfMatch.resolves([
          { _id: doc._id, lines: doc.lines, v: 123 },
        ])
        ctx.ProjectEntityHandler.getAllDocPathsFromProject.returns({
          'mock-doc-id-1': 'main.tex',
          'mock-doc-id-2': '/chapters/chapter1.tex',
        })
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            incrementalCompilesEnabled: true,
            rootDoc_id: 'mock-doc-id-2',
          }
        )
      })

      it('should still change the root path', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { rootResourcePath: 'chapters/chapter1.tex' } },
          })
        )
      })
    })

    describe('when root doc override is valid', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { rootDoc_id: 'mock-doc-id-2' }
        )
      })

      it('should change root path', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { rootResourcePath: 'chapters/chapter1.tex' } },
          })
        )
      })
    })

    describe('when root doc override is invalid', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { rootDoc_id: 'invalid-id' }
        )
      })

      it('should fallback to default root doc', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { rootResourcePath: 'main.tex' } },
          })
        )
      })
    })

    describe('when the project has an invalid compiler', function () {
      beforeEach(async function (ctx) {
        ctx.project.compiler = 'context'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should set the compiler to pdflatex', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { options: { compiler: 'pdflatex' } } },
          })
        )
      })
    })

    describe('when there is no valid root document', function () {
      beforeEach(async function (ctx) {
        ctx.project.rootDoc_id = 'not-valid'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should set to main.tex', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { rootResourcePath: 'main.tex' } },
          })
        )
      })
    })

    describe('when there is no valid root document and no main.tex document', function () {
      beforeEach(async function (ctx) {
        ctx.project.rootDoc_id = 'not-valid'
        ctx.docs = {
          '/other.tex': {
            name: 'other.tex',
            _id: 'mock-doc-id-1',
            lines: ['Hello', 'world'],
          },
          '/chapters/chapter1.tex': {
            name: 'chapter1.tex',
            _id: 'mock-doc-id-2',
            lines: ['Chapter 1'],
          },
        }
        ctx.ProjectEntityHandler.promises.getAllDocs.resolves(ctx.docs)
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should report a validation problem', function (ctx) {
        expect(ctx.result.status).to.equal('validation-problems')
      })
    })

    describe('when there is no valid root document and a single document which is not main.tex', function () {
      beforeEach(async function (ctx) {
        ctx.project.rootDoc_id = 'not-valid'
        ctx.docs = {
          '/other.tex': {
            name: 'other.tex',
            _id: 'mock-doc-id-1',
            lines: ['Hello', 'world'],
          },
        }
        ctx.ProjectEntityHandler.promises.getAllDocs.resolves(ctx.docs)
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should set io to the only file', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { rootResourcePath: 'other.tex' } },
          })
        )
      })
    })

    describe('with the draft option', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            draft: true,
          }
        )
      })

      it('should add the draft option into the request', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: { compile: { options: { draft: true } } },
          })
        )
      })
    })

    describe('with the optimizedCompiles option', function () {
      it('should enable png2pdf and checkpointing, leaving the image alone', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: {
                options: {
                  imageName: ctx.project.imageName,
                  png2pdf: true,
                  enableCheckpoint: true,
                },
              },
            },
          })
        )
      })

      it('should forward vorEndPage when checkpointing is enabled', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
            vor: true,
            vorEndPage: 7,
            vorViewPage: 5,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: {
                options: {
                  enableCheckpoint: true,
                  vor: true,
                  vorEndPage: 7,
                  vorViewPage: 5,
                },
              },
            },
          })
        )
      })

      it('should drop vorEndPage when checkpointing is not enabled', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'standard',
            optimizedCompiles: true,
            checkpointing: true,
            vor: true,
            vorEndPage: 7,
            vorViewPage: 5,
          }
        )

        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
        expect(opts.json.compile.options.vor).to.be.undefined
        expect(opts.json.compile.options.vorEndPage).to.be.undefined
        expect(opts.json.compile.options.vorViewPage).to.be.undefined
      })

      it('should not enable checkpointing for a standard compileGroup', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'standard',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: {
                options: {
                  compileGroup: 'standard',
                  png2pdf: false,
                },
              },
            },
          })
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
      })

      it('should not enable either optimisation without the option', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: {
                options: {
                  imageName: ctx.project.imageName,
                  png2pdf: false,
                },
              },
            },
          })
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
      })

      it('should keep png2pdf but not checkpointing when the image has no checkpointing build', async function (ctx) {
        ctx.project.imageName = 'mock-image-name-no-checkpointing'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: { options: { png2pdf: true } },
            },
          })
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
      })

      it('should keep png2pdf but not checkpointing when the project has no image', async function (ctx) {
        delete ctx.project.imageName
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: { options: { png2pdf: true } },
            },
          })
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
      })

      it('should look up the image ignoring the registry host', async function (ctx) {
        ctx.project.imageName = 'quay.io/sharelatex/mock-image-name'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: { options: { enableCheckpoint: true } },
            },
          })
        )
      })

      it('should fall back to the deployment default when the stored image is no longer offered', async function (ctx) {
        ctx.project.imageName = 'quay.io/sharelatex/texlive-full:2023.1'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'standard',
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: {
                options: {
                  imageName: ctx.Settings.currentImageName,
                },
              },
            },
          })
        )
      })

      it('should keep png2pdf but not checkpointing when the global setting is disabled', async function (ctx) {
        ctx.Settings.enableCheckpointCompiles = false
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            checkpointing: true,
          }
        )

        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match.any,
          sinon.match({
            json: {
              compile: { options: { png2pdf: true } },
            },
          })
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
      })

      it('should keep png2pdf but not checkpointing outside the checkpointing rollout', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: true,
            vor: true,
            vorEndPage: 7,
            vorViewPage: 5,
          }
        )

        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.png2pdf).to.equal(true)
        expect(opts.json.compile.options.enableCheckpoint).to.be.undefined
        expect(opts.json.compile.options.vor).to.be.undefined
      })

      it('should enable checkpointing and vor without optimizedCompiles', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            timeout: 100,
            compileGroup: 'priority',
            optimizedCompiles: false,
            checkpointing: true,
            vor: true,
            vorEndPage: 7,
            vorViewPage: 5,
          }
        )

        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.png2pdf).to.equal(false)
        expect(opts.json.compile.options.enableCheckpoint).to.equal(true)
        expect(opts.json.compile.options.vor).to.equal(true)
        expect(opts.json.compile.options.vorEndPage).to.equal(7)
        expect(opts.json.compile.options.vorViewPage).to.equal(5)
      })
    })

    describe('with an async compile', function () {
      // a clsi without async compiles turns the field away
      for (const [async, expected] of [
        [true, true],
        [undefined, undefined],
      ]) {
        it(`should ask clsi for async=${expected} when asked for ${async}`, async function (ctx) {
          await ctx.ClsiManager.promises.sendRequest(
            null,
            ctx.project._id,
            ctx.user_id,
            { async }
          )
          const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
          expect(opts.json.compile.options.async).to.equal(expected)
        })

        it(`should time the request to clsi apart when asked for async=${async}`, async function (ctx) {
          await ctx.ClsiManager.promises.sendRequest(
            null,
            ctx.project._id,
            ctx.user_id,
            { async }
          )
          expect(ctx.timers).to.deep.include([
            'compile.currentBackend',
            1,
            { async: async ? 'true' : 'false' },
          ])
        })
      }

      it('should send the context to record the build with, and its limits', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            async: true,
            asyncContext: { analyticsId: 'a1' },
            ownerAnalyticsId: 'o1',
            timeout: 60,
          }
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.asyncContext).to.deep.equal({
          analyticsId: 'a1',
          limits: { ownerAnalyticsId: 'o1', timeout: 60 },
        })
      })

      it('should send a wait override with an async compile', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { async: true, waitOverrideMs: 15_000 }
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.waitOverrideMs).to.equal(15_000)
      })

      it('should send no context with a sync compile', async function (ctx) {
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { asyncContext: { analyticsId: 'a1' } }
        )
        const [, opts] = ctx.FetchUtils.fetchStringWithResponse.lastCall.args
        expect(opts.json.compile.options.asyncContext).to.be.undefined
      })

      it('should not count the bibliography logs of a build still running', async function (ctx) {
        ctx.responseBody = {
          compile: {
            status: 'pending',
            buildId: '18fbe9e7564-30dcb2f71250c690',
            outputFiles: [],
          },
        }
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { async: true }
        )
        expect(ctx.Metrics.count).not.to.have.been.calledWith('blg_output_file')
      })

      it('should pass on the state of the build', async function (ctx) {
        ctx.responseBody = {
          compile: {
            status: 'pending',
            buildId: '18fbe9e7564-30dcb2f71250c690',
            outputFiles: [],
            stateVersion: 0,
          },
        }
        const result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { async: true }
        )
        expect(result).to.include({ stateVersion: 0 })
      })
    })

    describe('when the compile joined an async build', function () {
      it('should pass on the originating analytics context', async function (ctx) {
        const asyncContext = {
          analyticsId: 'originating-analytics-id',
          compileTrigger: 'initial',
        }
        ctx.responseBody.compile.first = true
        ctx.responseBody.compile.asyncContext = asyncContext

        const result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )

        expect(result.asyncContext).to.deep.equal(asyncContext)
      })

      for (const [first, counted] of [
        [true, true],
        [false, false],
      ]) {
        it(`should pass on first=${first} and count the bibliography logs: ${counted}`, async function (ctx) {
          ctx.responseBody.compile.first = first
          const result = await ctx.ClsiManager.promises.sendRequest(
            null,
            ctx.project._id,
            ctx.user_id,
            {}
          )
          expect(result.first).to.equal(first)
          expect(ctx.Metrics.count.calledWith('blg_output_file')).to.equal(
            counted
          )
        })
      }
    })

    describe('with a failed compile', function () {
      beforeEach(async function (ctx) {
        ctx.responseBody.compile.status = 'failure'
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should return a failure status', function (ctx) {
        expect(ctx.result.status).to.equal('failure')
      })
    })

    describe('with a sync conflict', function () {
      beforeEach(async function (ctx) {
        const conflictResponseBody = { compile: { status: 'conflict' } }
        ctx.FetchUtils.fetchStringWithResponse
          .withArgs(
            sinon.match.any,
            sinon.match({
              json: sinon.match(
                json => json.compile.options.syncType !== 'full'
              ),
            })
          )
          .resolves({
            body: JSON.stringify(conflictResponseBody),
            response: ctx.response,
          })
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {}
        )
      })

      it('should send two requests to CLSI', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledTwice
      })

      it('should call the CLSI first without syncType:full', function (ctx) {
        const compileOptions =
          ctx.FetchUtils.fetchStringWithResponse.getCall(0).args[1].json.compile
            .options
        expect(compileOptions.syncType).to.be.undefined
      })

      it('should call the CLSI a second time with syncType:full', function (ctx) {
        const compileOptions =
          ctx.FetchUtils.fetchStringWithResponse.getCall(1).args[1].json.compile
            .options
        expect(compileOptions.syncType).to.equal('full')
      })

      it('should return a success status', function (ctx) {
        ctx.result.status.should.equal('success')
      })
    })

    describe('with an unavailable response', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.onCall(0).resolves({
          body: JSON.stringify({ compile: { status: 'unavailable' } }),
          response: ctx.response,
        })
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free' }
        )
      })

      it('should send two requests to CLSI', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledTwice
      })

      it('should call the CLSI first without syncType:full', function (ctx) {
        const compileOptions =
          ctx.FetchUtils.fetchStringWithResponse.getCall(0).args[1].json.compile
            .options
        expect(compileOptions.syncType).to.be.undefined
      })

      it('should call the CLSI a second time with syncType:full', function (ctx) {
        const compileOptions =
          ctx.FetchUtils.fetchStringWithResponse.getCall(1).args[1].json.compile
            .options
        expect(compileOptions.syncType).to.equal('full')
      })

      it('should clear the CLSI server id cookie', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.clearServerId
        ).to.have.been.calledWith(ctx.project._id, ctx.user_id, 'free')
      })

      it('should return a success status', function (ctx) {
        expect(ctx.result.status).to.equal('success')
      })
    })

    describe('when another compile of the project is running', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.onCall(0).rejects(
          new RequestFailedError(
            'http://clsi.example.com',
            { method: 'POST' },
            { status: 423, headers: { raw: () => ({}) } },
            // a clsi that predates joins names the build that runs
            JSON.stringify({
              compile: {
                status: 'compile-in-progress',
                buildId: '18fbe9e7564-30dcb2f71250c690',
              },
            })
          )
        )
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should answer that a compile is in progress, without a build', function (ctx) {
        expect(ctx.result.status).to.equal('compile-in-progress')
        expect(ctx.result.buildId).to.be.undefined
        expect(ctx.result.clsiServerId).to.be.undefined
      })
    })

    describe('when CLSI returns a non-success response carrying a server id', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.rejects(
          new RequestFailedError(
            'https://clsi.example.com',
            { method: 'POST' },
            { status: 413 }
          )
        )
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should update the cookie persistence with the server id from the error response', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.setServerId
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'free',
          `${ctx.newClsiServerId}1`,
          ctx.clsiServerId
        )
      })

      it('should map the error response to a compile status', function (ctx) {
        expect(ctx.result.status).to.equal('project-too-large')
      })
    })

    describe('when CLSI returns 421 and the retry also fails', function () {
      beforeEach(function (ctx) {
        const failWith = status =>
          new RequestFailedError(
            'https://clsi.example.com',
            { method: 'POST' },
            { status }
          )
        ctx.FetchUtils.fetchStringWithResponse.onCall(0).rejects(failWith(421))
        ctx.FetchUtils.fetchStringWithResponse.onCall(1).rejects(failWith(421))
        ctx.FetchUtils.fetchStringWithResponse.onCall(2).rejects(failWith(421))
      })

      it('should retry once then return unavailable', async function (ctx) {
        const result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
          }
        )
        expect(result.status).to.equal('unavailable')
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledTwice
      })
    })

    describe('when CLSI returns 421 and the retry is unavailable', function () {
      beforeEach(async function (ctx) {
        const failWith = status =>
          new RequestFailedError(
            'https://clsi.example.com',
            { method: 'POST' },
            { status }
          )
        ctx.FetchUtils.fetchStringWithResponse.onCall(0).rejects(failWith(421))
        ctx.FetchUtils.fetchStringWithResponse.onCall(1).rejects(failWith(503))
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should compile once more on a new clsi server', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledThrice
        expect(
          ctx.ClsiCookieManager.promises.clearServerId
        ).to.have.been.calledWith(ctx.project._id, ctx.user_id, 'free')
      })

      it('should return a success status', function (ctx) {
        expect(ctx.result.status).to.equal('success')
      })
    })

    describe('without a persisted clsi server id', function () {
      beforeEach(async function (ctx) {
        ctx.ClsiCookieManager.promises.getServerId.resolves(undefined)
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should send neither a cookie nor the persisted clsi server id', function (ctx) {
        const { headers } =
          ctx.FetchUtils.fetchStringWithResponse.firstCall.args[1]
        expect(headers).not.to.have.property('Cookie')
        expect(headers).not.to.have.property('X-Persisted-CLSI-Server-Id')
      })
    })

    describe('when CLSI returns 421 and the retry succeeds', function () {
      beforeEach(async function (ctx) {
        const misdirected = { status: 421 }
        ctx.FetchUtils.fetchStringWithResponse
          .onCall(0)
          .rejects(
            new RequestFailedError(
              'https://clsi.example.com',
              { method: 'POST' },
              misdirected
            )
          )
        // haproxy sets a cookie for the server that rejected the request,
        // and none on the retry that already carries that cookie.
        ctx.getClsiServerIdFromResponse.reset()
        ctx.getClsiServerIdFromResponse.withArgs(misdirected).returns('clsi-b')
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should persist the server that rejected the request', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.setServerId.firstCall
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'free',
          'clsi-b',
          ctx.clsiServerId
        )
      })

      it('should send the retry to that server', function (ctx) {
        const { headers } =
          ctx.FetchUtils.fetchStringWithResponse.secondCall.args[1]
        expect(headers.Cookie).to.equal(`${ctx.clsiCookieKey}=clsi-b`)
        expect(headers['X-Persisted-CLSI-Server-Id']).to.equal('clsi-b')
      })

      it('should write the server the retry went to again', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.setServerId.secondCall
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'free',
          'clsi-b',
          'clsi-b'
        )
      })

      it('should return the server the retry went to', function (ctx) {
        expect(ctx.result.status).to.equal('success')
        expect(ctx.result.clsiServerId).to.equal('clsi-b')
      })
    })

    describe('when CLSI returns 421 without a new cookie', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse
          .onCall(0)
          .rejects(
            new RequestFailedError(
              'https://clsi.example.com',
              { method: 'POST' },
              { status: 421 }
            )
          )
        ctx.getClsiServerIdFromResponse.reset()
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should retry without a cookie or the persisted clsi server id', function (ctx) {
        const { headers } =
          ctx.FetchUtils.fetchStringWithResponse.secondCall.args[1]
        expect(headers).not.to.have.property('Cookie')
        expect(headers).not.to.have.property('X-Persisted-CLSI-Server-Id')
        expect(ctx.result.status).to.equal('success')
      })
    })

    describe('when CLSI returns 421 and the persistence cannot be updated', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse
          .onCall(0)
          .rejects(
            new RequestFailedError(
              'https://clsi.example.com',
              { method: 'POST' },
              { status: 421 }
            )
          )
        ctx.ClsiCookieManager.promises.setServerId
          .onFirstCall()
          .rejects(new Error('redis is down'))
        ctx.result = await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should still retry on the new server', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledTwice
        expect(ctx.result.status).to.equal('success')
      })
    })

    describe('when the resources fail the precompile check', function () {
      beforeEach(function (ctx) {
        ctx.ClsiFormatChecker.checkRecoursesForProblems.throws(
          new Error('failed')
        )
      })

      it('should throw an error', async function (ctx) {
        await expect(
          ctx.ClsiManager.promises.sendRequest(
            null,
            ctx.project._id,
            ctx.user_id,
            {}
          )
        ).to.be.rejected
      })
    })

    describe('when a new backend is configured (free)', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
          }
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('makes a request to the new backend', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledTwice
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard'
          )
        )
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.toString() ===
              `${ctx.Settings.apis.clsi_new.url}/project/${ctx.project._id}/user/${ctx.user_id}/compile?compileBackendClass=n4&compileGroup=standard`
          )
        )
      })
      it('should persist each backend with its own cookie manager', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.setServerId
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'free',
          `${ctx.newClsiServerId}1`,
          ctx.clsiServerId
        )
        expect(
          ctx.NewBackendClsiCookieManager.promises.setServerId
        ).to.have.been.calledWith(
          ctx.project._id,
          ctx.user_id,
          'standard',
          'n4',
          `${ctx.newClsiServerId}2`,
          ctx.clsiServerId
        )
      })
      it('should record an event', function (ctx) {
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(ctx.user_id, 'double-compile-result', {
          projectId: 'project-id',
          compileBackendClass: 'free',
          newCompileBackendClass: 'n4',
          status: 'success',
          compileTime: 1337,
          newCompileTime: 1337,
          clsiServerId: `${ctx.newClsiServerId}1`,
          newClsiServerId: `${ctx.newClsiServerId}2`,
          pdfSize: 42,
          newPdfSize: 42,
        })
      })
    })

    describe('when a new backend is configured and the compile is async', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        ctx.responseBody = {
          compile: {
            status: 'pending',
            buildId: '18fbe9e7564-30dcb2f71250c690',
            outputFiles: [],
          },
        }
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
            async: true,
          }
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('makes no request to the new backend', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledOnce
      })
    })

    describe('when a new backend is configured with low sample', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        ctx.Settings.apis.clsi_new.doubleCompileFree.sample = 0
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'free',
            compileGroup: 'standard',
          }
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('does not make a request to the new backend', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledOnce
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard'
          )
        )
      })
    })

    describe('when a new backend is configured (premium)', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        await ctx.ClsiManager.promises.sendRequest(
          null,
          ctx.project._id,
          ctx.user_id,
          {
            compileBackendClass: 'premium',
            compileGroup: 'priority',
          }
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('makes a request to the new backend', function (ctx) {
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledTwice
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/compile` &&
              url.searchParams.get('compileBackendClass') === 'premium' &&
              url.searchParams.get('compileGroup') === 'priority'
          )
        )
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.toString() ===
              `${ctx.Settings.apis.clsi_new.url}/project/${ctx.project._id}/user/${ctx.user_id}/compile?compileBackendClass=n4d&compileGroup=priority`
          )
        )
      })
      it('should record an event', function (ctx) {
        expect(
          ctx.AnalyticsManager.recordEventForUserInBackground
        ).to.have.been.calledWith(ctx.user_id, 'double-compile-result', {
          projectId: 'project-id',
          compileBackendClass: 'premium',
          newCompileBackendClass: 'n4d',
          status: 'success',
          compileTime: 1337,
          newCompileTime: 1337,
          clsiServerId: `${ctx.newClsiServerId}1`,
          newClsiServerId: `${ctx.newClsiServerId}2`,
          pdfSize: 42,
          newPdfSize: 42,
        })
      })
    })
  })

  describe('sendExternalRequest', function () {
    beforeEach(function (ctx) {
      ctx.submissionId = 'submission-id'
      ctx.clsiRequest = 'mock-request'
    })

    describe('with a successful compile', function () {
      beforeEach(async function (ctx) {
        ctx.outputFiles = [
          {
            url: `/project/${ctx.submissionId}/build/1234-5678/output/output.pdf`,
            path: 'output.pdf',
            type: 'pdf',
            build: '1234-5678',
          },
          {
            url: `/project/${ctx.submissionId}/build/1234-5678/output/output.log`,
            path: 'output.log',
            type: 'log',
            build: '1234-5678',
          },
        ]
        ctx.responseBody.compile.outputFiles = ctx.outputFiles.map(
          outputFile => ({
            ...outputFile,
            url: `http://${CLSI_HOST}${outputFile.url}`,
          })
        )
        ctx.result = await ctx.ClsiManager.promises.sendExternalRequest(
          ctx.submissionId,
          ctx.clsiRequest,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should send the request to the CLSI', function (ctx) {
        ctx.FetchUtils.fetchStringWithResponse.should.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname === `/project/${ctx.submissionId}/compile` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard'
          ),
          {
            method: 'POST',
            json: ctx.clsiRequest,
            headers: {
              Accept: 'application/json',
              'Content-Type': 'application/json',
              Cookie: `${ctx.clsiCookieKey}=${ctx.clsiServerId}`,
              'X-Persisted-CLSI-Server-Id': ctx.clsiServerId,
            },
            signal: sinon.match.instanceOf(AbortSignal),
          }
        )
      })

      it('should return the status and output files', function (ctx) {
        expect(ctx.result.status).to.equal('success')
        expect(ctx.result.outputFiles.map(f => f.path)).to.have.members(
          ctx.outputFiles.map(f => f.path)
        )
      })
    })

    describe('when the response does not set a new clsiserverid cookie', function () {
      // haproxy sends no Set-Cookie when it routed to the persisted server
      beforeEach(async function (ctx) {
        ctx.getClsiServerIdFromResponse.reset()
        ctx.getClsiServerIdFromResponse.returns(undefined)
        ctx.result = await ctx.ClsiManager.promises.sendExternalRequest(
          ctx.submissionId,
          ctx.clsiRequest,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should fall back to the persisted clsiServerId', function (ctx) {
        expect(ctx.result.clsiServerId).to.equal(ctx.clsiServerId)
      })
    })

    describe('with a failed compile', function () {
      beforeEach(async function (ctx) {
        ctx.responseBody.compile.status = 'failure'
        ctx.result = await ctx.ClsiManager.promises.sendExternalRequest(
          ctx.submissionId,
          ctx.clsiRequest,
          {}
        )
      })

      it('should return a failure status', function (ctx) {
        expect(ctx.result.status).to.equal('failure')
      })
    })

    describe('when the resources fail the precompile check', function () {
      beforeEach(async function (ctx) {
        ctx.ClsiFormatChecker.checkRecoursesForProblems.throws(
          new Error('failed')
        )
        ctx.responseBody.compile.status = 'failure'
      })

      it('should throw an error', async function (ctx) {
        await expect(
          ctx.ClsiManager.promises.sendExternalRequest(
            ctx.submissionId,
            ctx.clsiRequest,
            {}
          )
        ).to.be.rejected
      })
    })
  })

  describe('waitForCompile', function () {
    const buildId = '18fbe9e7564-30dcb2f71250c690'

    beforeEach(function (ctx) {
      ctx.FetchUtils.fetchJson.resolves({ status: 'success', outputFiles: [] })
      ctx.waitForCompile = (clsiServerId, { stateVersion, signal } = {}) =>
        ctx.ClsiManager.promises.waitForCompile(
          ctx.project._id,
          ctx.user_id,
          buildId,
          clsiServerId,
          { compileBackendClass: 'free', compileGroup: 'standard' },
          15_000,
          stateVersion,
          signal
        )
      ctx.requestedUrl = () => ctx.FetchUtils.fetchJson.lastCall.args[0]
    })

    it('should wait on the clsi it is given', async function (ctx) {
      await ctx.waitForCompile('clsi-3')
      expect(ctx.requestedUrl().pathname).to.equal(
        `/project/${ctx.project._id}/user/${ctx.user_id}/build/${buildId}/wait-for-compile`
      )
      expect(ctx.requestedUrl().searchParams.get('clsiserverid')).to.equal(
        'clsi-3'
      )
      expect(ctx.requestedUrl().searchParams.get('timeoutMs')).to.equal('15000')
    })

    it('should pass on the state of the build that the caller saw', async function (ctx) {
      await ctx.waitForCompile('clsi-3', { stateVersion: 2 })
      expect(ctx.requestedUrl().searchParams.get('stateVersion')).to.equal('2')
    })

    it('should send no state for a caller that saw none', async function (ctx) {
      await ctx.waitForCompile('clsi-3')
      expect(ctx.requestedUrl().searchParams.has('stateVersion')).to.equal(
        false
      )
    })

    for (const status of ['unavailable', 'expired']) {
      it(`should leave the clsi of the next compile to clsi-lb when the build is ${status}`, async function (ctx) {
        ctx.FetchUtils.fetchJson.resolves({ status, outputFiles: [] })
        await ctx.waitForCompile('clsi-3')
        expect(ctx.ClsiCookieManager.promises.clearServerId).not.to.have.been
          .called
      })
    }

    it('should stop waiting on clsi once its caller gave up', async function (ctx) {
      const ac = new AbortController()
      await ctx.waitForCompile('clsi-3', { signal: ac.signal })
      const { signal } = ctx.FetchUtils.fetchJson.lastCall.args[1]
      ac.abort()
      expect(signal.aborted).to.equal(true)
    })

    it('should time out a wait of a caller without a signal', async function (ctx) {
      await ctx.waitForCompile('clsi-3')
      const { signal } = ctx.FetchUtils.fetchJson.lastCall.args[1]
      expect(signal).to.be.an.instanceOf(AbortSignal)
    })

    it('should not look up a clsi when given none', async function (ctx) {
      await ctx.waitForCompile(null)
      expect(ctx.requestedUrl().searchParams.has('clsiserverid')).to.equal(
        false
      )
      expect(ctx.ClsiCookieManager.promises.getServerId).not.to.have.been.called
    })

    describe('once the build is done', function () {
      beforeEach(function (ctx) {
        ctx.answer = first => ({
          status: 'success',
          outputFiles: [
            {
              path: 'output.blg',
              type: 'blg',
              url: `http://clsi.example.com/project/${ctx.project._id}/user/${ctx.user_id}/build/${buildId}/output/output.blg`,
              build: buildId,
            },
          ],
          first,
          asyncContext: { analyticsId: 'a1' },
          instanceType: 'c4d',
        })
      })

      it('should pass on the first answer with its context', async function (ctx) {
        ctx.FetchUtils.fetchJson.resolves(ctx.answer(true))
        const result = await ctx.waitForCompile('clsi-3')
        expect(result).to.deep.include({
          first: true,
          asyncContext: { analyticsId: 'a1' },
          instanceType: 'c4d',
        })
      })

      it('should count the bibliography logs of the first answer', async function (ctx) {
        ctx.FetchUtils.fetchJson.resolves(ctx.answer(true))
        await ctx.waitForCompile('clsi-3')
        expect(ctx.Metrics.count).to.have.been.calledWith(
          'blg_output_file',
          1,
          1,
          { path: 'top-level' }
        )
      })

      it('should not count the bibliography logs of a later answer', async function (ctx) {
        ctx.FetchUtils.fetchJson.resolves(ctx.answer(false))
        const result = await ctx.waitForCompile('clsi-3')
        expect(result.first).to.equal(false)
        expect(ctx.Metrics.count).not.to.have.been.calledWith('blg_output_file')
      })
    })
  })

  describe('deleteAuxFiles', function () {
    describe('with the standard compileGroup', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.deleteAuxFiles(
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' },
          'node-1'
        )
      })

      it('should call the delete method in the standard CLSI', function (ctx) {
        ctx.FetchUtils.fetchString.should.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard' &&
              url.searchParams.get('clsiserverid') === 'node-1'
          ),
          { method: 'DELETE' }
        )
      })

      it('should clear the output.tar.gz files in clsi-cache', function (ctx) {
        ctx.ClsiCacheHandler.clearCache
          .calledWith(ctx.project._id, ctx.user_id)
          .should.equal(true)
      })

      it('should clear the project state from the docupdater', function (ctx) {
        ctx.DocumentUpdaterHandler.promises.clearProjectState
          .calledWith(ctx.project._id)
          .should.equal(true)
      })

      it('should clear the clsi persistance', function (ctx) {
        ctx.ClsiCookieManager.promises.clearServerId
          .calledWith(ctx.project._id, ctx.user_id, 'free')
          .should.equal(true)
      })

      it('should not persist a cookie on response', function (ctx) {
        expect(ctx.ClsiCookieManager.promises.setServerId).not.to.have.been
          .called
      })
    })

    describe('without a clsiserverid', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.deleteAuxFiles(
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'free', compileGroup: 'standard' }
        )
      })

      it('should clear the clsi persistence after the delete request wrote to it', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.clearServerId
        ).to.have.been.calledWith(ctx.project._id, ctx.user_id, 'free')
        expect(
          ctx.ClsiCookieManager.promises.clearServerId
        ).to.have.been.calledAfter(ctx.ClsiCookieManager.promises.setServerId)
      })
    })

    describe('when a new backend is configured', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        await ctx.ClsiManager.promises.deleteAuxFiles(
          ctx.project._id,
          ctx.user_id,
          { compileBackendClass: 'premium', compileGroup: 'priority' },
          'node-1'
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('should clear both cookies', function (ctx) {
        expect(
          ctx.ClsiCookieManager.promises.clearServerId
        ).to.have.been.calledWith(ctx.project._id, ctx.user_id, 'premium')
        expect(
          ctx.NewBackendClsiCookieManager.promises.clearServerId
        ).to.have.been.calledWith(ctx.project._id, ctx.user_id, 'n4d')
      })

      it('should forward delete request', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}` &&
              url.searchParams.get('compileBackendClass') === 'premium' &&
              url.searchParams.get('compileGroup') === 'priority' &&
              url.searchParams.get('clsiserverid') === 'node-1'
          ),
          { method: 'DELETE' }
        )
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === 'compiles.somewhere.test' &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}` &&
              url.searchParams.get('compileBackendClass') === 'n4d' &&
              url.searchParams.get('compileGroup') === 'priority' &&
              !url.searchParams.has('clsiserverid')
          ),
          sinon.match({ method: 'DELETE' })
        )
      })
    })
  })

  describe('wordCount', function () {
    describe('with root file', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.wordCount(
          ctx.project._id,
          ctx.user_id,
          false,
          { compileBackendClass: 'free', compileGroup: 'standard' },
          'node-1',
          { rootResourcePath: 'main.tex' }
        )
      })

      it('should call wordCount with root file', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledWith(
          sinon.match(
            url =>
              url.toString() ===
              `http://clsi.example.com/project/${ctx.project._id}/user/${ctx.user_id}/wordcount?compileBackendClass=free&compileGroup=standard&file=main.tex&image=mock-image-name&clsiserverid=node-1`
          )
        )
      })

      it('should post the project state as a history payload', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledWith(
          sinon.match.any,
          sinon.match(
            opts =>
              opts.method === 'POST' &&
              opts.json.compile.rawSnapshot != null &&
              opts.json.compile.options.syncType === 'history-full'
          )
        )
      })

      it('should not persist a cookie on response', function (ctx) {
        expect(ctx.ClsiCookieManager.promises.setServerId).not.to.have.been
          .called
      })
    })

    describe('when the clsi does not support the POST route', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchString
          .onFirstCall()
          .rejects(
            new RequestFailedError(
              'http://clsi.example.com',
              { method: 'POST' },
              { status: 404 }
            )
          )
        await ctx.ClsiManager.promises.wordCount(
          ctx.project._id,
          ctx.user_id,
          false,
          { compileBackendClass: 'free', compileGroup: 'standard' },
          'node-1',
          { rootResourcePath: 'main.tex' }
        )
      })

      it('should retry with a GET', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledTwice
        expect(ctx.FetchUtils.fetchString.secondCall.args[1]).to.deep.equal({
          method: 'GET',
        })
      })
    })

    describe('when a compile holds the compile dir lock', function () {
      beforeEach(async function (ctx) {
        ctx.FetchUtils.fetchString
          .onFirstCall()
          .rejects(
            new RequestFailedError(
              'http://clsi.example.com',
              { method: 'POST' },
              { status: 423 }
            )
          )
        ctx.result = await ctx.ClsiManager.promises.wordCount(
          ctx.project._id,
          ctx.user_id,
          false,
          { compileBackendClass: 'free', compileGroup: 'standard' },
          'node-1',
          { rootResourcePath: 'main.tex' }
        )
      })

      it('should count what is on disk rather than failing', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledTwice
        expect(ctx.FetchUtils.fetchString.secondCall.args[1]).to.deep.equal({
          method: 'GET',
        })
        expect(ctx.result).to.exist
      })
    })

    describe('with param file', function () {
      beforeEach(async function (ctx) {
        await ctx.ClsiManager.promises.wordCount(
          ctx.project._id,
          ctx.user_id,
          'other.tex',
          { compileBackendClass: 'free', compileGroup: 'standard' },
          'node-2',
          { rootResourcePath: 'main.tex' }
        )
      })

      it('should call wordCount with param file', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledWith(
          sinon.match(
            url =>
              url.host === CLSI_HOST &&
              url.pathname ===
                `/project/${ctx.project._id}/user/${ctx.user_id}/wordcount` &&
              url.searchParams.get('compileBackendClass') === 'free' &&
              url.searchParams.get('compileGroup') === 'standard' &&
              url.searchParams.get('clsiserverid') === 'node-2' &&
              url.searchParams.get('file') === 'other.tex' &&
              url.searchParams.get('image') === 'mock-image-name'
          )
        )
      })

      it('should not persist a cookie on response', function (ctx) {
        expect(ctx.ClsiCookieManager.promises.setServerId).not.to.have.been
          .called
      })
    })

    describe('when a new backend is configured', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.apis.clsi_new.url = 'https://compiles.somewhere.test'
        await ctx.ClsiManager.promises.wordCount(
          ctx.project._id,
          ctx.user_id,
          false,
          { compileBackendClass: 'premium', compileGroup: 'priority' },
          'node-1',
          { rootResourcePath: 'main.tex' }
        )
        // wait for the background task to finish
        await setTimeout(0)
      })

      it('should forward wordcount request', function (ctx) {
        expect(ctx.FetchUtils.fetchString).to.have.been.calledWith(
          sinon.match(
            url =>
              url.toString() ===
              `http://clsi.example.com/project/${ctx.project._id}/user/${ctx.user_id}/wordcount?compileBackendClass=premium&compileGroup=priority&file=main.tex&image=mock-image-name&clsiserverid=node-1`
          )
        )
        expect(ctx.FetchUtils.fetchStringWithResponse).to.have.been.calledWith(
          sinon.match(
            url =>
              url.toString() ===
              `${ctx.Settings.apis.clsi_new.url}/project/${ctx.project._id}/user/${ctx.user_id}/wordcount?compileBackendClass=n4d&compileGroup=priority&file=main.tex&image=mock-image-name`
          )
        )
      })
    })
  })
})

function _makeResources(project, docs, files) {
  const resources = []
  for (const [path, doc] of Object.entries(docs)) {
    resources.push({
      path: path.replace(/^\//, ''),
      content: doc.lines.join('\n'),
    })
  }
  for (const [path, file] of Object.entries(files)) {
    let url
    if (file.hash === GLOBAL_BLOB_HASH) {
      url = `${FILESTORE_URL}/history/global/hash/${file.hash}`
    } else {
      url = `${FILESTORE_URL}/history/project/${project.overleaf.history.id}/hash/${file.hash}`
    }
    resources.push({
      path: path.replace(/^\//, ''),
      url,
      modified: file.created.getTime(),
    })
  }
  return resources
}
