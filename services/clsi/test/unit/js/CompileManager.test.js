import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'
import { EventEmitter } from 'node:events'
import Path from 'node:path'
import sinon from 'sinon'
import Metrics from '../../../app/js/Metrics.js'

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../app/js/CompileManager'
)

// Stands in for the lock of a build, which its waiters listen to; a lock that
// is done is released as soon as a waiter listens.
function fakeLock(fields) {
  const lock = Object.assign(new EventEmitter(), { stateVersion: 0 }, fields)
  // as Lock.release
  lock.finish = () => {
    lock.runState = 'released'
    lock.emit('stateChanged')
  }
  lock.on('newListener', event => {
    if (event === 'stateChanged' && lock.done) {
      setImmediate(lock.finish)
    }
  })
  return lock
}

describe('CompileManager', () => {
  beforeEach(async ctx => {
    ctx.signal = new AbortController().signal
    ctx.projectId = 'project-id-123'
    ctx.userId = '1234'
    ctx.resources = 'mock-resources'
    ctx.outputFiles = [
      {
        path: 'output.log',
        type: 'log',
      },
      {
        path: 'output.pdf',
        type: 'pdf',
      },
    ]
    ctx.buildFiles = [
      {
        path: 'output.log',
        type: 'log',
        build: '1234-5678',
      },
      {
        path: 'output.pdf',
        type: 'pdf',
        build: '1234-5678',
      },
    ]
    ctx.buildId = '00000000000-0000000000000000'
    ctx.commandOutput = 'Dummy output'
    ctx.compileBaseDir = '/compile/dir'
    ctx.outputBaseDir = '/output/dir'
    ctx.clsiCacheBaseDir = '/clsi-cache/dir'
    ctx.compileDir = `${ctx.compileBaseDir}/${ctx.projectId}-${ctx.userId}`
    ctx.outputDir = `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}`

    ctx.LatexRunner = {
      promises: {
        runLatex: sinon.stub().resolves({}),
      },
    }
    ctx.ResourceWriter = {
      promises: {
        syncResourcesToDisk: sinon.stub().resolves(ctx.resources),
      },
    }
    ctx.OutputFileFinder = {
      ASYNC_ANSWER_FILE: 'overleaf.async.json',
      ASYNC_MARKER_FILE: 'overleaf.async.first',
      promises: {
        findOutputFiles: sinon.stub().resolves({
          outputFiles: ctx.outputFiles,
          allEntries: ctx.outputFiles.map(f => f.path).concat(['main.tex']),
        }),
      },
    }
    ctx.OutputCacheManager = {
      BUILD_REGEX: /^[0-9a-f]+-[0-9a-f]+$/,
      CACHE_SUBDIR: 'generated-files',
      getRestoredBuildId: (editorId, buildId) => `${editorId}-${buildId}`,
      promises: {
        queueDirOperation: sinon.stub().callsArg(1),
        addRestoredBuildUnqueued: sinon.stub().resolves(),
        saveOutputFiles: sinon
          .stub()
          .resolves({ outputFiles: ctx.buildFiles, buildId: ctx.buildId }),
      },
    }
    ctx.Settings = {
      path: {
        compilesDir: ctx.compileBaseDir,
        outputDir: ctx.outputBaseDir,
        clsiCacheDir: ctx.clsiCacheBaseDir,
        synctexBaseDir: sinon.stub(),
      },
      clsi: {
        docker: {
          image: 'SOMEIMAGE',
        },
      },
      apis: {
        clsi: {
          downloadHost: 'http://clsi.example.com',
          outputUrlPrefix: '/zone/b',
        },
      },
      maxRssLogThresholdBytes: 2 * 1024 * 1024 * 1024,
    }
    ctx.Settings.path.synctexBaseDir
      .withArgs(`${ctx.projectId}-${ctx.userId}`)
      .returns(ctx.compileDir)
    ctx.child_process = {
      exec: sinon.stub(),
      execFile: sinon.stub().yields(),
    }
    ctx.CommandRunner = {
      canRunSyncTeXInOutputDir: sinon.stub().returns(false),
      computeLoadFactor: sinon.stub().returns(0.4),
      promises: {
        run: sinon.stub().callsFake((_1, _2, _3, _4, _5, _6, compileGroup) => {
          if (compileGroup === 'synctex' || compileGroup === 'synctex-output') {
            return Promise.resolve({ stdout: ctx.commandOutput })
          } else {
            return Promise.resolve({
              stdout: 'Encoding: ascii\nWords in text: 2',
            })
          }
        }),
      },
    }
    ctx.DraftModeManager = {
      promises: {
        injectDraftMode: sinon.stub().resolves(),
      },
    }
    ctx.TikzManager = {
      promises: {
        checkMainFile: sinon.stub().resolves(false),
      },
    }
    ctx.lock = fakeLock({
      release: sinon.stub(),
      runState: 'syncing',
      queueToRun: sinon.stub().resolves(true),
    })
    ctx.LockManager = {
      acquire: sinon.stub().returns(ctx.lock),
      getExistingLock: sinon.stub(),
    }
    ctx.SynctexOutputParser = {
      parseViewOutput: sinon.stub(),
      parseEditOutput: sinon.stub(),
    }

    ctx.dirStats = {
      isDirectory: sinon.stub().returns(true),
    }
    ctx.fileStats = {
      isFile: sinon.stub().returns(true),
    }
    ctx.fsPromises = {
      lstat: sinon.stub(),
      stat: sinon.stub(),
      readFile: sinon.stub(),
      writeFile: sinon.stub().resolves(),
      readdir: sinon.stub().resolves([]),
      mkdir: sinon.stub().resolves(),
      // Fork delta: the sandbox compile directory is made writable by the
      // container user before the compile pipeline starts.
      chmod: sinon.stub().resolves(),
      rm: sinon.stub().resolves(),
      unlink: sinon.stub().resolves(),
      rmdir: sinon.stub().resolves(),
    }
    ctx.fsPromises.lstat.withArgs(ctx.compileDir).resolves(ctx.dirStats)
    ctx.fsPromises.stat
      .withArgs(Path.join(ctx.compileDir, 'output.synctex.gz'))
      .resolves(ctx.fileStats)

    ctx.CLSICacheHandler = {
      notifyCLSICacheAboutBuild: sinon.stub(),
      downloadLatestCompileCache: sinon.stub().resolves(),
      downloadOutputDotSynctexFromCompileCache: sinon.stub().resolves(),
    }

    ctx.HistoryResourceWriter = {
      syncResourcesToDisk: sinon.stub().resolves({
        resourceList: ctx.resources,
        baseHistoryVersion: undefined,
      }),
      saveSlowPngList: sinon.stub().resolves(),
    }

    ctx.Png2Pdf = {
      isEnabled: sinon.stub().returns(true),
    }

    ctx.LatexMetrics = { enableLatexMkMetrics: sinon.stub() }

    ctx.StatsManager = { sampleRequest: sinon.stub().returns(false) }

    vi.doMock('../../../app/js/LatexRunner', () => ({
      default: ctx.LatexRunner,
    }))

    vi.doMock('../../../app/js/ResourceWriter', () => ({
      default: ctx.ResourceWriter,
    }))

    vi.doMock('../../../app/js/OutputFileFinder', () => ({
      default: ctx.OutputFileFinder,
    }))

    vi.doMock('../../../app/js/OutputCacheManager', () => ({
      default: ctx.OutputCacheManager,
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.Settings,
    }))

    ctx.logger = {
      debug: sinon.stub(),
      info: sinon.stub(),
      warn: sinon.stub(),
      error: sinon.stub(),
    }
    vi.doMock('@overleaf/logger', () => ({
      default: ctx.logger,
    }))

    vi.doMock('@overleaf/metrics', () => ({
      default: {
        inc: sinon.stub(),
        timing: sinon.stub(),
        gauge: sinon.stub(),
        histogram: sinon.stub(),
        Timer: sinon.stub().returns({ done: sinon.stub() }),
      },
    }))

    vi.doMock('child_process', () => ({
      default: ctx.child_process,
    }))

    vi.doMock('../../../app/js/CommandRunner', () => ({
      default: ctx.CommandRunner,
    }))

    vi.doMock('../../../app/js/DraftModeManager', () => ({
      default: ctx.DraftModeManager,
    }))

    vi.doMock('../../../app/js/TikzManager', () => ({
      default: ctx.TikzManager,
    }))

    vi.doMock('../../../app/js/LockManager', () => ({
      default: ctx.LockManager,
    }))

    vi.doMock('../../../app/js/SynctexOutputParser', () => ({
      default: ctx.SynctexOutputParser,
    }))

    vi.doMock('fs/promises', () => ({
      default: ctx.fsPromises,
    }))

    vi.doMock('../../../app/js/CLSICacheHandler', () => ({
      default: ctx.CLSICacheHandler,
    }))

    vi.doMock(
      '../../../app/js/HistoryResourceWriter',
      () => ctx.HistoryResourceWriter
    )

    vi.doMock('../../../app/js/Png2Pdf', () => ({
      default: ctx.Png2Pdf,
    }))

    vi.doMock('../../../app/js/LatexMetrics', () => ({
      default: ctx.LatexMetrics,
    }))

    vi.doMock('../../../app/js/StatsManager', () => ({
      default: ctx.StatsManager,
    }))

    vi.doMock('../../../app/js/Metrics', () => ({
      default: Metrics,
    }))

    ctx.CompileState = {
      ...(await vi.importActual('../../../app/js/CompileState.js')),
      recordUse: sinon.stub(),
      clearUse: sinon.stub(),
      addBuild: sinon.stub(),
    }
    vi.doMock('../../../app/js/CompileState', () => ctx.CompileState)

    ctx.CompileManager = (await import(MODULE_PATH)).default
  })

  describe('doCompileWithLock', () => {
    beforeEach(ctx => {
      ctx.request = {
        resources: ctx.resources,
        rootResourcePath: (ctx.rootResourcePath = 'main.tex'),
        project_id: ctx.projectId,
        user_id: ctx.userId,
        compiler: (ctx.compiler = 'pdflatex'),
        timeout: (ctx.timeout = 42000),
        imageName: (ctx.image = 'example.com/image'),
        flags: (ctx.flags = ['-file-line-error']),
        compileGroup: (ctx.compileGroup = 'compile-group'),
        stopOnFirstError: false,
        metricsOpts: {
          path: 'clsi-perf',
          method: 'minimal',
          compile: 'initial',
        },
      }
      ctx.env = {
        OVERLEAF_PROJECT_ID: ctx.projectId,
      }
    })

    describe('when the project is locked', () => {
      beforeEach(async ctx => {
        const error = new Error('locked')
        ctx.LockManager.acquire.throws(error)
        await expect(
          ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        ).to.be.rejectedWith(error)
      })

      it('should not create the compile directory', ctx => {
        expect(ctx.fsPromises.mkdir).not.to.have.been.called
      })

      it('should not run LaTeX', ctx => {
        expect(ctx.LatexRunner.promises.runLatex).not.to.have.been.called
      })
    })

    describe('when a cleanup removes the compile dir meanwhile', () => {
      beforeEach(async ctx => {
        ctx.LockManager.acquire.callsFake(async () => {
          // fsPromises.mkdir resolves the path only when it created the dir
          ctx.fsPromises.mkdir.withArgs(ctx.compileDir).resolves(ctx.compileDir)
          return ctx.lock
        })
        ctx.stats = {}
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          ctx.stats,
          {},
          ctx.signal
        )
      })

      it('should run as an initial compile', ctx => {
        expect(ctx.stats.isInitialCompile).to.equal(1)
      })
    })

    describe('normally', () => {
      beforeEach(async ctx => {
        ctx.Modules = (await import('../../../app/js/Modules.js')).default
        ctx.notify = sinon.spy(ctx.Modules, 'notify')
        ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      afterEach(ctx => {
        ctx.notify.restore()
      })

      it('should record the use once the compile finished', ctx => {
        expect(ctx.CompileState.recordUse).to.have.been.calledWith(
          `${ctx.projectId}-${ctx.userId}`
        )
        expect(ctx.CompileState.recordUse).to.have.been.calledBefore(
          ctx.lock.release
        )
        expect(ctx.CompileState.recordUse).to.have.been.calledAfter(
          ctx.LatexRunner.promises.runLatex
        )
      })

      it('should ensure that the compile directory exists', ctx => {
        expect(ctx.fsPromises.mkdir).to.have.been.calledWith(ctx.compileDir, {
          recursive: true,
        })
      })

      it('should write the resources to disk', ctx => {
        expect(
          ctx.ResourceWriter.promises.syncResourcesToDisk
        ).to.have.been.calledWith(ctx.request, ctx.compileDir)
      })

      it('should notify compileStarting between the sync and the run', ctx => {
        expect(ctx.notify).to.have.been.calledWith('compileStarting', {
          request: ctx.request,
          compileDir: ctx.compileDir,
          compileName: `${ctx.projectId}-${ctx.userId}`,
        })
        expect(ctx.notify.withArgs('compileStarting')).to.have.been.calledAfter(
          ctx.ResourceWriter.promises.syncResourcesToDisk
        )
        expect(
          ctx.notify.withArgs('compileStarting')
        ).to.have.been.calledBefore(ctx.LatexRunner.promises.runLatex)
      })

      it('should run LaTeX', ctx => {
        expect(ctx.LatexRunner.promises.runLatex).to.have.been.calledWith(
          `${ctx.projectId}-${ctx.userId}`,
          {
            directory: ctx.compileDir,
            mainFile: ctx.rootResourcePath,
            compiler: ctx.compiler,
            timeout: ctx.timeout,
            image: ctx.image,
            flags: ctx.flags,
            environment: ctx.env,
            compileGroup: ctx.compileGroup,
            stopOnFirstError: ctx.request.stopOnFirstError,
            stats: sinon.match.object,
            timings: sinon.match.object,
          }
        )
      })

      it('should find the output files', ctx => {
        expect(
          ctx.OutputFileFinder.promises.findOutputFiles
        ).to.have.been.calledWith(ctx.resources, ctx.compileDir)
      })

      it('should return the output files with their urls', ctx => {
        expect(ctx.result.outputFiles).to.deep.equal(
          ctx.buildFiles.map(file => ({
            url: `http://clsi.example.com/project/${ctx.projectId}/user/${ctx.userId}/build/${file.build}/output/${file.path}`,
            ...file,
          }))
        )
      })

      it('should report a compile without an output.pdf as failed', ctx => {
        expect(ctx.result.status).to.equal('failure')
      })

      it('should not inject draft mode by default', ctx => {
        expect(ctx.DraftModeManager.promises.injectDraftMode).not.to.have.been
          .called
      })
    })

    describe('with performance metric collection', () => {
      it('should enable latexmk metrics when sampleRequest returns true', async ctx => {
        ctx.StatsManager.sampleRequest.returns(true)
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
        expect(ctx.LatexMetrics.enableLatexMkMetrics).to.have.been.calledWith(
          sinon.match.object
        )
      })

      it('should enable latexmk metrics when sampleRequest returns false', async ctx => {
        ctx.StatsManager.sampleRequest.returns(false)
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
        expect(ctx.LatexMetrics.enableLatexMkMetrics).to.have.been.calledWith(
          sinon.match.object
        )
      })

      it('should enable latexmk metrics when sampleRequest returns undefined', async ctx => {
        ctx.StatsManager.sampleRequest.returns(undefined)
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
        expect(ctx.LatexMetrics.enableLatexMkMetrics).to.have.been.calledWith(
          sinon.match.object
        )
      })
    })

    describe('with max-rss timing', () => {
      beforeEach(ctx => {
        ctx.request.metricsOpts.path = 'other'
        ctx.observeSpy = sinon.spy(Metrics.compileMaxRssBytes, 'observe')
      })

      afterEach(ctx => {
        ctx.observeSpy.restore()
      })

      describe('when the compile reports a max-rss timing', () => {
        beforeEach(async ctx => {
          ctx.LatexRunner.promises.runLatex.callsFake(async (id, opts) => {
            opts.timings['max-rss'] = 123456
            return {}
          })
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        })

        it('should record the max-rss metric in bytes', ctx => {
          expect(ctx.observeSpy).to.have.been.calledWith(
            {
              engine: ctx.compiler,
              compile: ctx.request.metricsOpts.compile,
              group: ctx.compileGroup,
            },
            123456 * 1024
          )
        })

        it('should not log a compile below the max-rss threshold', ctx => {
          expect(ctx.logger.warn).not.to.have.been.calledWith(
            sinon.match.object,
            'compile exceeded max rss threshold'
          )
        })
      })

      describe('when the compile exceeds the max-rss threshold', () => {
        beforeEach(async ctx => {
          ctx.LatexRunner.promises.runLatex.callsFake(async (id, opts) => {
            opts.timings['max-rss'] = 4 * 1024 * 1024 // 4 GiB in kbytes
            return {}
          })
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        })

        it('should log the compile', ctx => {
          expect(ctx.logger.warn).to.have.been.calledWith(
            {
              projectId: ctx.projectId,
              userId: ctx.userId,
              maxRssBytes: 4 * 1024 * 1024 * 1024,
              engine: ctx.compiler,
              compile: ctx.request.metricsOpts.compile,
              group: ctx.compileGroup,
              imageName: ctx.image,
            },
            'compile exceeded max rss threshold'
          )
        })
      })

      describe('when the compile does not report a max-rss timing', () => {
        beforeEach(async ctx => {
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        })

        it('should not record the max-rss metric', ctx => {
          expect(ctx.observeSpy).not.to.have.been.called
        })
      })
    })

    describe('with draft mode', () => {
      beforeEach(async ctx => {
        ctx.request.draft = true
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should inject the draft mode header', ctx => {
        expect(
          ctx.DraftModeManager.promises.injectDraftMode
        ).to.have.been.calledWith(ctx.compileDir + '/' + ctx.rootResourcePath)
      })
    })

    describe('with a check option', () => {
      beforeEach(async ctx => {
        ctx.request.check = 'error'
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should run chktex', ctx => {
        expect(ctx.LatexRunner.promises.runLatex).to.have.been.calledWith(
          `${ctx.projectId}-${ctx.userId}`,
          {
            directory: ctx.compileDir,
            mainFile: ctx.rootResourcePath,
            compiler: ctx.compiler,
            timeout: ctx.timeout,
            image: ctx.image,
            flags: ctx.flags,
            environment: {
              CHKTEX_OPTIONS: '-nall -e9 -e10 -w15 -w16',
              CHKTEX_EXIT_ON_ERROR: 1,
              CHKTEX_ULIMIT_OPTIONS: '-t 5 -v 64000',
              OVERLEAF_PROJECT_ID: ctx.projectId,
            },
            compileGroup: ctx.compileGroup,
            stopOnFirstError: ctx.request.stopOnFirstError,
            stats: sinon.match.object,
            timings: sinon.match.object,
          }
        )
      })
    })

    describe('with a knitr file and check options', () => {
      beforeEach(async ctx => {
        ctx.request.rootResourcePath = 'main.Rtex'
        ctx.request.check = 'error'
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should not run chktex', ctx => {
        expect(ctx.LatexRunner.promises.runLatex).to.have.been.calledWith(
          `${ctx.projectId}-${ctx.userId}`,
          {
            directory: ctx.compileDir,
            mainFile: 'main.Rtex',
            compiler: ctx.compiler,
            timeout: ctx.timeout,
            image: ctx.image,
            flags: ctx.flags,
            environment: ctx.env,
            compileGroup: ctx.compileGroup,
            stopOnFirstError: ctx.request.stopOnFirstError,
            stats: sinon.match.object,
            timings: sinon.match.object,
          }
        )
      })
    })

    describe('when the compile fails', () => {
      for (const [kind, flag] of [
        ['with an error', null],
        ['by timing out', 'timedout'],
        ['by being stopped', 'terminated'],
      ]) {
        describe(kind, () => {
          beforeEach(async ctx => {
            const error = new Error('failed!')
            if (flag) error[flag] = true
            ctx.LatexRunner.promises.runLatex.rejects(error)
            ctx.OutputCacheManager.promises.saveOutputFiles.callsFake(
              async ({ timings }) => {
                ctx.compileTimeAtSave = timings.compile
                return { outputFiles: ctx.buildFiles, buildId: ctx.buildId }
              }
            )
            await ctx.CompileManager.promises.doCompileWithLock(
              ctx.request,
              {},
              {},
              ctx.signal
            )
          })

          it('should pass the compile time to the output cache', ctx => {
            expect(ctx.compileTimeAtSave).to.be.a('number')
          })
        })
      }
    })

    describe('for the smoke test', () => {
      beforeEach(async ctx => {
        // as the smoke test of this clsi sends it
        ctx.request.project_id = `smoketest-${process.pid}`
        ctx.request.metricsOpts.path = 'health-check'
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should run past the limits', ctx => {
        expect(ctx.LockManager.acquire).to.have.been.calledWith(
          sinon.match.string,
          sinon.match({ isSmokeTest: true })
        )
      })
    })

    describe('for a health check of another project', () => {
      beforeEach(async ctx => {
        // as web sends it for /status/compiler
        ctx.request.metricsOpts.path = 'health-check'
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should keep to the limits', ctx => {
        expect(ctx.LockManager.acquire).to.have.been.calledWith(
          ctx.compileDir,
          sinon.match({ isSmokeTest: false })
        )
      })
    })

    it('should count the compile by the share of a CPU it may use', async ctx => {
      await ctx.CompileManager.promises.doCompileWithLock(
        ctx.request,
        {},
        {},
        ctx.signal
      )
      expect(ctx.CommandRunner.computeLoadFactor).to.have.been.calledWith(
        ctx.request
      )
      expect(ctx.LockManager.acquire).to.have.been.calledWith(
        ctx.compileDir,
        sinon.match({ loadFactor: 0.4 })
      )
    })

    describe('when a sync compile has to wait to run', () => {
      beforeEach(ctx => {
        ctx.lock.queueToRun.returns(
          new Promise(resolve => {
            ctx.startRun = resolve
          })
        )
        ctx.result = ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          (ctx.timings = {}),
          ctx.signal
        )
      })

      it('should run it only once it may', async ctx => {
        await new Promise(resolve => setTimeout(resolve, 10))
        expect(ctx.LatexRunner.promises.runLatex).not.to.have.been.called
        ctx.startRun(true)
        await ctx.result
        expect(ctx.LatexRunner.promises.runLatex).to.have.been.called
      })

      it('should answer that it was stopped when stopped before it ran', async ctx => {
        ctx.startRun(false)
        expect(await ctx.result).to.include({ status: 'terminated' })
        expect(ctx.LatexRunner.promises.runLatex).not.to.have.been.called
        expect(ctx.lock.release).to.have.been.calledOnce
      })
    })

    describe('with a build id', () => {
      beforeEach(async ctx => {
        ctx.request.buildId = ctx.buildId
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should not offer the build to compiles that find the lock', ctx => {
        // it saves no answer to wait for
        expect(ctx.lock).not.to.have.property('buildId')
      })
    })

    describe('for a sync compile from history', () => {
      beforeEach(async ctx => {
        Object.assign(ctx.request, {
          isCompileFromHistory: true,
          syncType: 'history-full',
          baseHistoryVersion: 40,
          rawChangeOperations: [],
          buildId: ctx.buildId,
        })
        ctx.HistoryResourceWriter.syncResourcesToDisk.resolves({
          resourceList: ctx.resources,
          baseHistoryVersion: 40,
        })
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should not offer the build to compiles that find the lock', ctx => {
        // web waits for the build of a caller that does not ask for async
        expect(ctx.lock).not.to.have.property('buildId')
      })
    })

    describe('in async mode', () => {
      beforeEach(ctx => {
        // as the request parser only allows for a compile from history
        Object.assign(ctx.request, {
          isCompileFromHistory: true,
          syncType: 'history-full',
          baseHistoryVersion: 40,
          rawChangeOperations: [],
        })
        ctx.HistoryResourceWriter.syncResourcesToDisk.resolves({
          resourceList: ctx.resources,
          baseHistoryVersion: 40,
        })
        ctx.request.async = true
        ctx.request.buildId = ctx.buildId
        ctx.request.asyncContext = { analyticsId: 'a1' }
        ctx.Settings.apis.clsi.instanceType = 'c4d'
        // the lock is released once the build is done
        ctx.buildDone = new Promise(resolve => {
          ctx.lock.release.callsFake(resolve)
        })
        ctx.fsPromises.writeFile = sinon.stub().resolves()
        ctx.answerPath = `${ctx.outputDir}/generated-files/${ctx.buildId}/overleaf.async.json`
        ctx.savedAnswer = () =>
          JSON.parse(
            ctx.fsPromises.writeFile.withArgs(ctx.answerPath).firstCall.args[1]
          )
      })

      describe('normally', () => {
        beforeEach(async ctx => {
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should offer the build to compiles that find the lock', ctx => {
          expect(ctx.lock).to.include({ buildId: ctx.buildId })
        })

        it('should answer with the pending build', ctx => {
          expect(ctx.result).to.include({
            status: 'pending',
            buildId: ctx.buildId,
            stateVersion: 0,
          })
        })

        it('should save the answer of the build', ctx => {
          expect(ctx.savedAnswer()).to.include({ status: 'failure' })
        })

        it('should save the instance type that ran the build', ctx => {
          expect(ctx.savedAnswer()).to.include({ instanceType: 'c4d' })
        })

        it('should save the context of the request with the answer', ctx => {
          expect(ctx.savedAnswer().asyncContext).to.deep.equal({
            analyticsId: 'a1',
          })
        })

        it('should leave the build dir of the output files to record', ctx => {
          expect(ctx.CompileState.addBuild).not.to.have.been.called
        })

        it('should release the lock once the build is done', ctx => {
          expect(ctx.lock.release).to.have.been.calledOnce
        })

        it('should leave the answer to the waits to hand out', ctx => {
          expect(ctx.fsPromises.writeFile).not.to.have.been.calledWith(
            `${ctx.outputDir}/generated-files/${ctx.buildId}/overleaf.async.first`
          )
        })

        it('should save the answer before it releases the lock', ctx => {
          // waiters read the answer once the lock is released
          sinon.assert.callOrder(
            ctx.fsPromises.writeFile.withArgs(ctx.answerPath),
            ctx.lock.release
          )
        })
      })

      describe('with an initial wait', () => {
        beforeEach(ctx => {
          ctx.Settings.asyncCompileInitialWaitMs = 10_000
          ctx.OutputCacheManager.promises.saveOutputFiles.resolves({
            outputFiles: [
              { path: 'output.pdf', type: 'pdf', size: 1337, build: 'b1' },
            ],
            buildId: 'b1',
          })
          // the wait finds the lock of the build, released once it is done
          ctx.buildLock = fakeLock({ ...ctx.lock, isExpired: () => false })
          ctx.buildDone.then(() => {
            if (ctx.waitersMissTheRelease) return
            ctx.buildLock.done = true
            ctx.buildLock.finish()
          })
          ctx.LockManager.acquire.returns(ctx.buildLock)
          ctx.LockManager.getExistingLock
            .withArgs(ctx.compileDir)
            .returns(ctx.buildLock)
          ctx.markerPath = `${ctx.outputDir}/generated-files/${ctx.buildId}/overleaf.async.first`
          ctx.compile = (signal = ctx.signal) =>
            ctx.CompileManager.promises.doCompileWithLock(
              ctx.request,
              (ctx.stats = {}),
              (ctx.timings = {}),
              signal
            )
        })

        it('should answer with a build that is done by then', async ctx => {
          const result = await ctx.compile()
          expect(result).to.include({
            status: 'success',
            buildId: ctx.buildId,
            first: true,
          })
          expect(result.outputFiles.map(file => file.path)).to.deep.equal([
            'output.pdf',
          ])
        })

        it('should wait for the build through a change of its state', async ctx => {
          ctx.waitersMissTheRelease = true
          const listening = new Promise(resolve => {
            ctx.buildLock.on('newListener', event => {
              if (event === 'stateChanged') resolve()
            })
          })
          const result = ctx.compile()
          await listening
          // e.g. it starts to run
          ctx.buildLock.stateVersion++
          ctx.buildLock.emit('stateChanged')
          await ctx.buildDone
          ctx.buildLock.done = true
          ctx.buildLock.finish()
          expect(await result).to.include({
            status: 'success',
            buildId: ctx.buildId,
          })
        })

        it('should answer with the pending build when it is not done by then', async ctx => {
          ctx.Settings.asyncCompileInitialWaitMs = 10
          ctx.waitersMissTheRelease = true
          const result = await ctx.compile()
          expect(result).to.deep.include({
            status: 'pending',
            buildId: ctx.buildId,
            stateVersion: 0,
          })
          await ctx.buildDone
        })

        it('should answer with the build when saving its answer fails', async ctx => {
          ctx.fsPromises.writeFile
            .withArgs(ctx.answerPath)
            .rejects(new Error('no space left on device'))
          const result = await ctx.compile()
          expect(result).to.include({ status: 'success', buildId: ctx.buildId })
        })

        it('should leave the answer of the build to the waits once its caller left', async ctx => {
          const caller = new AbortController()
          const result = ctx.compile(caller.signal)
          caller.abort()
          expect(await result).to.include({ status: 'pending' })
          await ctx.buildDone
          expect(ctx.fsPromises.writeFile).not.to.have.been.calledWith(
            ctx.markerPath
          )
        })
      })

      it('should time the wait to run of a build that runs right away too', async ctx => {
        ctx.request.metricsOpts.path = 'other'
        const observe = sinon.spy(Metrics.waitToRunDurationSeconds, 'observe')
        try {
          const timings = {}
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            timings,
            ctx.signal
          )
          await ctx.buildDone
          expect(timings.waitToRun).to.be.within(0, 40)
          expect(observe).to.have.been.calledOnce
        } finally {
          observe.restore()
        }
      })

      describe('with a wait override', () => {
        beforeEach(async ctx => {
          ctx.request.waitOverrideMs = 50
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            (ctx.timings = {}),
            ctx.signal
          )
        })

        it('should answer pending at once', ctx => {
          expect(ctx.result).to.include({ status: 'pending' })
        })

        it('should make the build wait that long after its sync before it queues to run', async ctx => {
          expect(ctx.lock.queueToRun).not.to.have.been.called
          await ctx.buildDone
          expect(ctx.lock.queueToRun).to.have.been.calledOnce
          expect(ctx.timings.waitToRun).to.be.at.least(40)
        })
      })

      describe('when stopped during a wait override', () => {
        beforeEach(async ctx => {
          ctx.request.waitOverrideMs = 60_000
          ctx.lock.queueToRun.resolves(false)
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        })

        it('should end the wait at once', async ctx => {
          // as stopWaiting does
          ctx.lock.emit('stateChanged')
          await ctx.buildDone
          expect(ctx.savedAnswer()).to.include({ status: 'terminated' })
        })
      })

      describe('when stopped during its sync, with a wait override', () => {
        beforeEach(async ctx => {
          ctx.request.waitOverrideMs = 60_000
          // as stopWaiting does, before the wait listens
          ctx.lock.runState = 'stopped'
          ctx.lock.queueToRun.resolves(false)
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
        })

        it('should skip the wait', async ctx => {
          await ctx.buildDone
          expect(ctx.savedAnswer()).to.include({ status: 'terminated' })
        })
      })

      describe('when the build has to wait to run', () => {
        beforeEach(async ctx => {
          ctx.lock.queueToRun.returns(
            new Promise(resolve => {
              ctx.startRun = () => {
                resolve(true)
              }
            })
          )
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            (ctx.timings = {}),
            ctx.signal
          )
        })

        it('should answer with the pending build', ctx => {
          expect(ctx.result).to.include({
            status: 'pending',
            buildId: ctx.buildId,
          })
        })

        it('should write the files before it waits', ctx => {
          expect(ctx.HistoryResourceWriter.syncResourcesToDisk).to.have.been
            .called
        })

        it('should time the wait to run apart from the sync', async ctx => {
          await new Promise(resolve => setTimeout(resolve, 50))
          ctx.startRun()
          await ctx.buildDone
          expect(ctx.timings.waitToRun).to.be.at.least(40)
          expect(ctx.timings.sync).to.be.below(40)
        })

        it('should record the time it waited to run', async ctx => {
          ctx.request.metricsOpts.path = 'other'
          const observe = sinon.spy(Metrics.waitToRunDurationSeconds, 'observe')
          try {
            ctx.startRun()
            await ctx.buildDone
            expect(observe).to.have.been.calledWith(
              {
                compile: ctx.request.metricsOpts.compile,
                group: ctx.compileGroup,
              },
              ctx.timings.waitToRun / 1000
            )
          } finally {
            observe.restore()
          }
        })

        it('should run the build only once it may', async ctx => {
          expect(ctx.LatexRunner.promises.runLatex).not.to.have.been.called
          ctx.startRun()
          await ctx.buildDone
          expect(ctx.LatexRunner.promises.runLatex).to.have.been.called
        })
      })

      it('should record a build stopped before it may run as terminated, with its wait to run', async ctx => {
        ctx.request.metricsOpts.path = 'other'
        ctx.lock.queueToRun.resolves(false)
        const inc = sinon.spy(Metrics.compilesTotal, 'inc')
        const observe = sinon.spy(Metrics.waitToRunDurationSeconds, 'observe')
        try {
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
          expect(inc).to.have.been.calledOnceWith(
            sinon.match({ status: 'terminated' })
          )
          expect(observe).to.have.been.calledOnce
        } finally {
          inc.restore()
          observe.restore()
        }
      })

      describe('when the build is stopped, or out of time, before it may run', () => {
        beforeEach(async ctx => {
          ctx.lock.queueToRun.resolves(false)
          await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should not run the build', ctx => {
          expect(ctx.LatexRunner.promises.runLatex).not.to.have.been.called
        })

        it('should answer that the build was stopped', ctx => {
          expect(ctx.savedAnswer()).to.include({ status: 'terminated' })
        })

        it('should save the answer before it releases the lock', ctx => {
          sinon.assert.callOrder(
            ctx.fsPromises.writeFile.withArgs(ctx.answerPath),
            ctx.lock.release
          )
        })
      })

      describe('when the build succeeds', () => {
        beforeEach(async ctx => {
          ctx.OutputCacheManager.promises.saveOutputFiles.resolves({
            outputFiles: [
              { path: 'output.pdf', type: 'pdf', size: 1337, build: 'b1' },
            ],
            buildId: 'b1',
          })
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should count as a recent successful compile', ctx => {
          expect(
            ctx.CompileManager.timeSinceLastSuccessfulCompile()
          ).to.be.below(1000)
        })
      })

      describe('when compiling from history', () => {
        beforeEach(async ctx => {
          ctx.request.isCompileFromHistory = true
          ctx.HistoryResourceWriter.syncResourcesToDisk.resolves({
            resourceList: ctx.resources,
            baseHistoryVersion: 42,
          })
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should answer with the version of the project it compiles', ctx => {
          expect(ctx.result.baseHistoryVersion).to.equal(42)
        })
      })

      describe('when saving the output files fails', () => {
        beforeEach(async ctx => {
          ctx.OutputCacheManager.promises.saveOutputFiles.rejects(
            new Error('no space left on device')
          )
          const buildDir = `${ctx.outputDir}/generated-files/${ctx.buildId}`
          // fsPromises.mkdir resolves the path only when it created the dir
          ctx.fsPromises.mkdir.withArgs(buildDir).resolves(buildDir)
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should save an error answer for the build', ctx => {
          expect(ctx.savedAnswer()).to.include({ status: 'error' })
        })

        it('should record the build dir it created for the answer', ctx => {
          expect(ctx.CompileState.addBuild).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            ctx.buildId
          )
        })

        it('should release the lock', ctx => {
          expect(ctx.lock.release).to.have.been.calledOnce
        })
      })

      describe('when saving the answer fails', () => {
        beforeEach(async ctx => {
          ctx.fsPromises.writeFile.rejects(new Error('no space left on device'))
          ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            {},
            {},
            ctx.signal
          )
          await ctx.buildDone
        })

        it('should release the lock', ctx => {
          expect(ctx.lock.release).to.have.been.calledOnce
        })
      })
    })

    describe('when a compile from history finds an async build', () => {
      beforeEach(async ctx => {
        // the same module instance as CompileManager's
        ctx.Errors = (await import('../../../app/js/Errors.js')).default
        ctx.fromHistory = {
          isCompileFromHistory: true,
          syncType: 'history-full',
          baseHistoryVersion: 40,
          rawChangeOperations: [[], []],
        }
        ctx.otherBuildId = '18fbe9e7564-0123456789abcdef'
        ctx.HistoryResourceWriter.syncResourcesToDisk.resolves({
          resourceList: ctx.resources,
          baseHistoryVersion: 42,
        })
        ctx.fsPromises.writeFile = sinon.stub().resolves()
        // the async build of another editor takes the lock
        const buildDone = new Promise(resolve => {
          ctx.lock.release.callsFake(resolve)
        })
        await ctx.CompileManager.promises.doCompileWithLock(
          {
            ...ctx.request,
            ...ctx.fromHistory,
            async: true,
            buildId: ctx.otherBuildId,
            editorId: 'ca7e4cfe-0000-4000-8000-000000000001',
            asyncContext: { analyticsId: 'a1', isAutoCompile: true },
          },
          {},
          {},
          ctx.signal
        )
        await buildDone
        ctx.runningLock = fakeLock({
          buildId: ctx.lock.buildId,
          build: ctx.lock.build,
          expiresAt: Date.now() + 60_000,
          isExpired: () => false,
          done: true,
        })
        ctx.LockManager.getExistingLock
          .withArgs(ctx.compileDir)
          .returns(ctx.runningLock)
        ctx.LockManager.acquire.rejects(
          new ctx.Errors.AlreadyCompilingError('compile in progress')
        )
        ctx.answer = {
          status: 'success',
          stats: { 'latex-runs': 1 },
          timings: { compileE2E: 1234 },
          outputFiles: [{ path: 'output.pdf', build: ctx.otherBuildId }],
          clsiCacheShard: 'shard-1',
        }
        ctx.answerPath = `${ctx.outputDir}/generated-files/${ctx.otherBuildId}/overleaf.async.json`
        ctx.markerPath = `${ctx.outputDir}/generated-files/${ctx.otherBuildId}/overleaf.async.first`
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .resolves(JSON.stringify(ctx.answer))
        ctx.compileAlongside = (request, signal = ctx.signal) =>
          ctx.CompileManager.promises.doCompileWithLock(
            {
              ...ctx.request,
              ...ctx.fromHistory,
              editorId: 'ca7e4cfe-0000-4000-8000-000000000002',
              // web gives every compile a build id
              buildId: ctx.buildId,
              ...request,
            },
            (ctx.stats = {}),
            (ctx.timings = {}),
            signal
          )
        ctx.asyncCompileAlongside = request =>
          ctx.compileAlongside({
            async: true,
            buildId: ctx.buildId,
            ...request,
          })
      })

      it('should answer an async compile of the same version and options with that build', async ctx => {
        const result = await ctx.asyncCompileAlongside({})
        expect(result).to.deep.equal({
          status: 'pending',
          buildId: ctx.otherBuildId,
          baseHistoryVersion: 42,
          stateVersion: 0,
        })
      })

      it('should answer an async compile with that build when it is done within the initial wait', async ctx => {
        ctx.Settings.asyncCompileInitialWaitMs = 10_000
        const result = await ctx.asyncCompileAlongside({})
        expect(result).to.deep.include({
          status: 'success',
          buildId: ctx.otherBuildId,
          outputFiles: ctx.answer.outputFiles,
          baseHistoryVersion: 42,
          first: true,
        })
      })

      it('should preserve the originating analytics context when a joined build completes during the initial wait', async ctx => {
        ctx.Settings.asyncCompileInitialWaitMs = 10_000
        const asyncContext = {
          analyticsId: 'originating-analytics-id',
          isAutoCompile: true,
        }
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .resolves(JSON.stringify({ ...ctx.answer, asyncContext }))

        const result = await ctx.asyncCompileAlongside({
          asyncContext: {
            analyticsId: 'joining-analytics-id',
            isAutoCompile: false,
          },
        })

        expect(result.asyncContext).to.deep.equal(asyncContext)
      })

      it('should answer an async compile that sends the files another way with that build', async ctx => {
        const result = await ctx.asyncCompileAlongside({
          syncType: 'history-incremental',
          baseHistoryVersion: 42,
          rawChangeOperations: [],
        })
        expect(result).to.include({
          status: 'pending',
          buildId: ctx.otherBuildId,
        })
      })

      it('should answer an async compile that may restore from clsi-cache with that build', async ctx => {
        // a web pod turns it on for a while after clsi was short of capacity
        const result = await ctx.asyncCompileAlongside({
          compileFromClsiCache: true,
        })
        expect(result).to.include({
          status: 'pending',
          buildId: ctx.otherBuildId,
        })
      })

      it('should turn away an async compile of another version', async ctx => {
        await expect(
          ctx.asyncCompileAlongside({ rawChangeOperations: [[], [], []] })
        ).to.be.rejectedWith(ctx.Errors.AlreadyCompilingError)
      })

      it('should turn away an async compile with other options', async ctx => {
        // e.g. a switch to draft mode for a faster compile
        await expect(
          ctx.asyncCompileAlongside({ draft: true })
        ).to.be.rejectedWith(ctx.Errors.AlreadyCompilingError)
      })

      it('should turn away a compile of the same version once the build was stopped', async ctx => {
        ctx.runningLock.runState = 'stopped'
        await expect(ctx.asyncCompileAlongside({})).to.be.rejectedWith(
          ctx.Errors.AlreadyCompilingError
        )
      })

      it('should turn away a sync compile of the same version and options', async ctx => {
        // web waits for the build of a caller that does not ask for async
        await expect(ctx.compileAlongside({})).to.be.rejectedWith(
          ctx.Errors.AlreadyCompilingError
        )
      })
    })

    describe('when a compile from history finds an async build that syncs its files', () => {
      beforeEach(async ctx => {
        ctx.Errors = (await import('../../../app/js/Errors.js')).default
        ctx.asyncFromHistory = {
          ...ctx.request,
          isCompileFromHistory: true,
          syncType: 'history-full',
          baseHistoryVersion: 40,
          rawChangeOperations: [[], []],
          async: true,
        }
        ctx.otherBuildId = '18fbe9e7564-0123456789abcdef'
        ctx.fsPromises.writeFile = sinon.stub().resolves()
        const syncing = new Promise(resolve => {
          ctx.HistoryResourceWriter.syncResourcesToDisk.callsFake(() => {
            resolve()
            return new Promise((resolve, reject) => {
              ctx.sync = { resolve, reject }
            })
          })
        })
        ctx.build = ctx.CompileManager.promises.doCompileWithLock(
          { ...ctx.asyncFromHistory, buildId: ctx.otherBuildId },
          {},
          {},
          ctx.signal
        )
        await syncing
        ctx.LockManager.getExistingLock
          .withArgs(ctx.compileDir)
          .returns(ctx.lock)
        ctx.LockManager.acquire.rejects(
          new ctx.Errors.AlreadyCompilingError('compile in progress')
        )
        ctx.asyncCompileAlongside = () =>
          ctx.CompileManager.promises.doCompileWithLock(
            { ...ctx.asyncFromHistory, buildId: ctx.buildId },
            {},
            {},
            ctx.signal
          )
      })

      it('should answer an async compile of the same version and options with that build while it syncs', async ctx => {
        expect(await ctx.asyncCompileAlongside()).to.include({
          status: 'pending',
          buildId: ctx.otherBuildId,
        })
        expect(ctx.HistoryResourceWriter.syncResourcesToDisk).to.have.been
          .calledOnce
      })

      it('should answer the compiles that joined a build that fails to sync with an error', async ctx => {
        const answerPath = `${ctx.outputDir}/generated-files/${ctx.otherBuildId}/overleaf.async.json`
        const joined = await ctx.asyncCompileAlongside()
        ctx.sync.reject(new Error('sync failed'))
        await expect(ctx.build).to.be.rejectedWith('sync failed')
        expect(joined).to.include({ buildId: ctx.otherBuildId })
        expect(
          JSON.parse(
            ctx.fsPromises.writeFile.withArgs(answerPath).firstCall.args[1]
          )
        ).to.include({ status: 'error' })
        sinon.assert.callOrder(
          ctx.fsPromises.writeFile.withArgs(answerPath),
          ctx.lock.release
        )
      })

      it('should answer the compiles that joined a build that misses updates with the version to sync from', async ctx => {
        const answerPath = `${ctx.outputDir}/generated-files/${ctx.otherBuildId}/overleaf.async.json`
        await ctx.asyncCompileAlongside()
        const error = new ctx.Errors.MissingUpdatesError('needs more updates', {
          baseHistoryVersion: 41,
        })
        ctx.sync.reject(error)
        await expect(ctx.build).to.be.rejectedWith(error)
        // as the caller of the build, they sync again from that version
        expect(
          JSON.parse(
            ctx.fsPromises.writeFile.withArgs(answerPath).firstCall.args[1]
          )
        ).to.include({ status: 'missing-updates', baseHistoryVersion: 41 })
      })

      it('should answer a compile that joined within its initial wait with the version to sync from', async ctx => {
        ctx.Settings.asyncCompileInitialWaitMs = 10_000
        ctx.lock.isExpired = () => false
        ctx.lock.release.callsFake(ctx.lock.finish)
        const joined = ctx.asyncCompileAlongside()
        await new Promise(resolve => setTimeout(resolve, 10))
        const error = new ctx.Errors.MissingUpdatesError('needs more updates', {
          baseHistoryVersion: 41,
        })
        ctx.sync.reject(error)
        await expect(ctx.build).to.be.rejectedWith(error)
        expect(await joined).to.include({
          status: 'missing-updates',
          baseHistoryVersion: 41,
        })
      })
    })

    describe('when docker shuts down during the compile', () => {
      beforeEach(async ctx => {
        const error = new Error('write EPIPE')
        error.code = 'EPIPE'
        ctx.LatexRunner.promises.runLatex.rejects(error)
        ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should answer that clsi is unavailable', ctx => {
        expect(ctx.result.status).to.equal('unavailable')
      })
    })

    describe('when the request is for validation only', () => {
      beforeEach(async ctx => {
        ctx.request.check = 'validate'
        ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should answer with the result of the validation', ctx => {
        expect(ctx.result.status).to.equal('validation-pass')
      })
    })

    describe('when the compile times out', () => {
      beforeEach(async ctx => {
        const error = new Error('timed out!')
        error.timedout = true
        ctx.LatexRunner.promises.runLatex.rejects(error)
        ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should answer with the status of the compile', ctx => {
        expect(ctx.result.status).to.equal('timedout')
        expect(ctx.result.error).to.equal('timed out!')
      })

      it('should clear the compile directory', ctx => {
        for (const { path } of ctx.buildFiles) {
          expect(ctx.fsPromises.unlink).to.have.been.calledWith(
            ctx.compileDir + '/' + path
          )
        }
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(
          ctx.compileDir + '/main.tex'
        )
        expect(ctx.fsPromises.rmdir).to.have.been.calledWith(ctx.compileDir)
      })
    })

    describe('when the compile is manually stopped', () => {
      beforeEach(async ctx => {
        const error = new Error('terminated!')
        error.terminated = true
        ctx.LatexRunner.promises.runLatex.rejects(error)
        ctx.result = await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      })

      it('should answer with the status of the compile', ctx => {
        expect(ctx.result.status).to.equal('terminated')
        expect(ctx.result.error).to.equal('terminated!')
      })

      it('should clear the compile directory', ctx => {
        for (const { path } of ctx.buildFiles) {
          expect(ctx.fsPromises.unlink).to.have.been.calledWith(
            ctx.compileDir + '/' + path
          )
        }
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(
          ctx.compileDir + '/main.tex'
        )
        expect(ctx.fsPromises.rmdir).to.have.been.calledWith(ctx.compileDir)
      })
    })

    describe('with the output files of the compile', () => {
      const compileWith = (ctx, outputFiles) => {
        ctx.OutputCacheManager.promises.saveOutputFiles.resolves({
          outputFiles,
          buildId: ctx.buildId,
        })
        return ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          {},
          {},
          ctx.signal
        )
      }
      const log = { path: 'output.log', type: 'log', build: '1234-5678' }

      it('should report a compile with an output.pdf as successful', async ctx => {
        const pdf = {
          path: 'output.pdf',
          type: 'pdf',
          size: 1337,
          build: '1234-5678',
        }
        const result = await compileWith(ctx, [pdf, log])
        expect(result.status).to.equal('success')
      })

      it('should report a compile with an empty output.pdf as failed', async ctx => {
        const pdf = {
          path: 'output.pdf',
          type: 'pdf',
          size: 0,
          build: '1234-5678',
        }
        const result = await compileWith(ctx, [pdf, log])
        expect(result.status).to.equal('failure')
      })

      it('should not take a fake_output.pdf for the output', async ctx => {
        const pdf = {
          path: 'fake_output.pdf',
          type: 'pdf',
          size: 1337,
          build: '1234-5678',
        }
        const result = await compileWith(ctx, [pdf, log])
        expect(result.status).to.equal('failure')
      })

      it('should report a compile that stopped on the first error', async ctx => {
        ctx.request.stopOnFirstError = true
        const result = await compileWith(ctx, [log])
        expect(result.status).to.equal('stopped-on-first-error')
      })
    })

    describe('with slow pngs from latexmk metrics', () => {
      beforeEach(ctx => {
        ctx.request.isCompileFromHistory = true
        ctx.request.png2pdf = true
      })

      it('should save the slow png list for the next compile', async ctx => {
        const stats = {
          latexmk: {
            'latexmk-png-slow': ['images/alpha.png', 'images/palette.png'],
          },
        }

        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          stats,
          {},
          ctx.signal
        )

        expect(
          ctx.HistoryResourceWriter.saveSlowPngList
        ).to.have.been.calledWith(`${ctx.projectId}-${ctx.userId}`, [
          'images/alpha.png',
          'images/palette.png',
        ])
      })

      it('should not fail compile when saving the slow png list fails', async ctx => {
        ctx.HistoryResourceWriter.saveSlowPngList.rejects(
          new Error('save failed')
        )

        await expect(
          ctx.CompileManager.promises.doCompileWithLock(
            ctx.request,
            { latexmk: { 'latexmk-png-slow': ['images/alpha.png'] } },
            {},
            ctx.signal
          )
        ).to.be.fulfilled
      })
    })
  })

  describe('stopCompile', () => {
    beforeEach(async ctx => {
      ctx.lock = fakeLock({ done: true, stopWaiting: sinon.stub() })
      ctx.LockManager.getExistingLock.returns(ctx.lock)
      ctx.LatexRunner.promises.killLatex = sinon.stub().resolves()
      await ctx.CompileManager.promises.stopCompile(ctx.projectId, ctx.userId)
    })

    it('should stop a build that waits to run', ctx => {
      expect(ctx.lock.stopWaiting).to.have.been.called
    })

    it('should stop a running compile', ctx => {
      expect(ctx.LatexRunner.promises.killLatex).to.have.been.called
    })

    it('should wait for the compile to release its lock', async ctx => {
      const lock = fakeLock({ stopWaiting: sinon.stub() })
      ctx.LockManager.getExistingLock.returns(lock)
      let stopped = false
      const stopping = ctx.CompileManager.promises
        .stopCompile(ctx.projectId, ctx.userId)
        .finally(() => (stopped = true))
      await new Promise(resolve => setImmediate(resolve))
      expect(stopped).to.equal(false)
      lock.finish()
      await stopping
    })
  })

  describe('waitForCompile', () => {
    beforeEach(ctx => {
      ctx.answerPath = `${ctx.outputDir}/generated-files/${ctx.buildId}/overleaf.async.json`
      ctx.markerPath = `${ctx.outputDir}/generated-files/${ctx.buildId}/overleaf.async.first`
      ctx.waitForCompile = () =>
        ctx.CompileManager.promises.waitForCompile(
          ctx.projectId,
          ctx.userId,
          ctx.buildId,
          AbortSignal.timeout(50)
        )
    })

    describe('while the build runs', () => {
      beforeEach(ctx => {
        ctx.runningLock = fakeLock({
          buildId: ctx.buildId,
          isExpired: () => false,
        })
        ctx.LockManager.getExistingLock
          .withArgs(ctx.compileDir)
          .returns(ctx.runningLock)
        ctx.waitForCompileSeeing = stateVersion =>
          ctx.CompileManager.promises.waitForCompile(
            ctx.projectId,
            ctx.userId,
            ctx.buildId,
            AbortSignal.timeout(60_000),
            stateVersion
          )
      })

      it('should answer pending with the state of the build once the time is up', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({
          status: 'pending',
          stateVersion: 0,
        })
        expect(ctx.fsPromises.readFile).not.to.have.been.called
        expect(ctx.fsPromises.writeFile).not.to.have.been.called
      })

      it('should stop listening to the build once the time is up', async ctx => {
        await ctx.waitForCompile()
        expect(ctx.runningLock.listenerCount('stateChanged')).to.equal(0)
      })

      it('should answer with the new state of the build once it changes', async ctx => {
        const answer = ctx.waitForCompileSeeing(0)
        ctx.runningLock.stateVersion = 1
        ctx.runningLock.emit('stateChanged')
        expect(await answer).to.deep.equal({
          status: 'pending',
          stateVersion: 1,
        })
      })

      it('should answer at once a caller that missed a change of the build', async ctx => {
        ctx.runningLock.stateVersion = 1
        expect(await ctx.waitForCompileSeeing(0)).to.deep.equal({
          status: 'pending',
          stateVersion: 1,
        })
      })

      it('should stop waiting once the caller left', async ctx => {
        const caller = new AbortController()
        const waiting = ctx.CompileManager.promises.waitForCompile(
          ctx.projectId,
          ctx.userId,
          ctx.buildId,
          caller.signal
        )
        caller.abort()
        expect(await waiting).to.deep.equal({
          status: 'pending',
          stateVersion: 0,
        })
        expect(ctx.fsPromises.readFile).not.to.have.been.called
      })
    })

    describe('when the run of the build outlived its lock', () => {
      beforeEach(ctx => {
        ctx.LockManager.getExistingLock.withArgs(ctx.compileDir).returns({
          buildId: ctx.buildId,
          isExpired: () => true,
        })
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .rejects(Object.assign(new Error('not found'), { code: 'ENOENT' }))
      })

      it('should answer that the build expired', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({ status: 'expired' })
      })
    })

    describe('once the build is done', () => {
      beforeEach(ctx => {
        ctx.LockManager.getExistingLock.withArgs(ctx.compileDir).returns(
          fakeLock({
            buildId: ctx.buildId,
            done: true,
            isExpired: () => false,
          })
        )
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .resolves(JSON.stringify({ status: 'success', outputFiles: [] }))
      })

      it('should answer with the answer of the build, as the first', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({
          status: 'success',
          outputFiles: [],
          first: true,
        })
      })

      it('should take the answer that the run left on the lock', async ctx => {
        // also when saving the answer failed
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .rejects(Object.assign(new Error('not found'), { code: 'ENOENT' }))
        ctx.LockManager.getExistingLock.withArgs(ctx.compileDir).returns(
          fakeLock({
            buildId: ctx.buildId,
            answer: JSON.stringify({ status: 'success', outputFiles: [] }),
            done: true,
            isExpired: () => false,
          })
        )
        expect(await ctx.waitForCompile()).to.deep.equal({
          status: 'success',
          outputFiles: [],
          first: true,
        })
      })

      it('should mark the answer as handed out, next to it', async ctx => {
        await ctx.waitForCompile()
        expect(ctx.fsPromises.writeFile).to.have.been.calledWith(
          ctx.markerPath,
          '',
          { flag: 'wx' }
        )
      })

      it('should leave the answer to the next caller once the caller left', async ctx => {
        ctx.LockManager.getExistingLock.withArgs(ctx.compileDir).returns()
        const caller = new AbortController()
        caller.abort()
        expect(
          await ctx.CompileManager.promises.waitForCompile(
            ctx.projectId,
            ctx.userId,
            ctx.buildId,
            caller.signal
          )
        ).to.deep.equal({ status: 'pending' })
        expect(ctx.fsPromises.writeFile).not.to.have.been.called
      })

      it('should hand out an answer that it read as the time ran out', async ctx => {
        const timer = new AbortController()
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .callsFake(async () => {
            timer.abort()
            return JSON.stringify({ status: 'success', outputFiles: [] })
          })
        expect(
          await ctx.CompileManager.promises.waitForCompile(
            ctx.projectId,
            ctx.userId,
            ctx.buildId,
            timer.signal
          )
        ).to.deep.equal({ status: 'success', outputFiles: [], first: true })
      })

      describe('when another caller had the answer first', () => {
        beforeEach(ctx => {
          ctx.fsPromises.writeFile
            .withArgs(ctx.markerPath)
            .rejects(Object.assign(new Error('exists'), { code: 'EEXIST' }))
        })

        it('should answer that it is not the first', async ctx => {
          expect(await ctx.waitForCompile()).to.include({
            status: 'success',
            first: false,
          })
        })
      })

      describe('when marking the answer fails', () => {
        beforeEach(ctx => {
          ctx.fsPromises.writeFile
            .withArgs(ctx.markerPath)
            .rejects(Object.assign(new Error('denied'), { code: 'EACCES' }))
        })

        it('should answer that it is not the first, to record none twice', async ctx => {
          expect(await ctx.waitForCompile()).to.include({
            status: 'success',
            first: false,
          })
        })
      })
    })

    describe('while another build runs', () => {
      beforeEach(ctx => {
        ctx.LockManager.getExistingLock.withArgs(ctx.compileDir).returns({
          buildId: '18fbe9e7564-0123456789abcdef',
          isExpired: () => false,
        })
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .rejects(Object.assign(new Error('not found'), { code: 'ENOENT' }))
      })

      it('should not wait for that build', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({ status: 'expired' })
      })
    })

    describe('without an answer for the build', () => {
      beforeEach(ctx => {
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .rejects(Object.assign(new Error('not found'), { code: 'ENOENT' }))
      })

      it('should answer that the build expired', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({ status: 'expired' })
        expect(ctx.fsPromises.writeFile).not.to.have.been.called
      })
    })

    describe('with a part of the answer for the build', () => {
      beforeEach(ctx => {
        // clsi stopped while it saved the answer
        ctx.fsPromises.readFile
          .withArgs(ctx.answerPath, 'utf-8')
          .resolves('{"status":"succ')
      })

      it('should answer that the build expired', async ctx => {
        expect(await ctx.waitForCompile()).to.deep.equal({ status: 'expired' })
        expect(ctx.fsPromises.writeFile).not.to.have.been.called
      })
    })
  })

  describe('clearProject', () => {
    beforeEach(async ctx => {
      ctx.Modules = (await import('../../../app/js/Modules.js')).default
      ctx.notify = sinon.stub(ctx.Modules, 'notify').resolves()
    })

    afterEach(ctx => {
      ctx.notify.restore()
    })

    it('should notify compileDirRemoved with the compile name', async ctx => {
      await ctx.CompileManager.promises.clearProject(
        `${ctx.projectId}-${ctx.userId}`
      )

      expect(ctx.notify).to.have.been.calledWith('compileDirRemoved', {
        compileName: `${ctx.projectId}-${ctx.userId}`,
      })
    })

    it('should clear the compile directory', async ctx => {
      await ctx.CompileManager.promises.clearProject(
        `${ctx.projectId}-${ctx.userId}`
      )

      expect(ctx.fsPromises.rm).to.have.been.calledWith(ctx.compileDir, {
        force: true,
        recursive: true,
      })
    })

    it('should forget the use of the compile, unless a newer one arrived', async ctx => {
      await ctx.CompileManager.promises.clearProject(
        `${ctx.projectId}-${ctx.userId}`,
        1000
      )

      expect(ctx.CompileState.clearUse).to.have.been.calledWith(
        `${ctx.projectId}-${ctx.userId}`,
        1000
      )
    })
  })

  describe('syncing', () => {
    beforeEach(ctx => {
      ctx.page = 1
      ctx.h = 42.23
      ctx.v = 87.56
      ctx.width = 100.01
      ctx.height = 234.56
      ctx.line = 5
      ctx.column = 3
      ctx.filename = 'main.tex'
    })

    describe('syncFromCode', () => {
      beforeEach(ctx => {
        ctx.records = [{ page: 1, h: 2, v: 3, width: 4, height: 5 }]
        ctx.SynctexOutputParser.parseViewOutput
          .withArgs(ctx.commandOutput)
          .returns(ctx.records)
      })

      describe('normal case', () => {
        beforeEach(async ctx => {
          ctx.result = await ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.line,
            ctx.column,
            ''
          )
        })

        it('should execute the synctex binary', ctx => {
          const outputFilePath = `${ctx.compileDir}/output.pdf`
          const inputFilePath = `${ctx.compileDir}/${ctx.filename}`
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'view',
              '-i',
              `${ctx.line}:${ctx.column}:${inputFilePath}`,
              '-o',
              outputFilePath,
            ],
            ctx.compileDir,
            ctx.Settings.clsi.docker.image,
            60000,
            {},
            'synctex'
          )
        })

        it('should return the parsed output', ctx => {
          expect(ctx.result).to.deep.equal({
            codePositions: ctx.records,
            downloadedFromCache: false,
          })
        })

        it('should not record a use of the compile', ctx => {
          expect(ctx.CompileState.recordUse).not.to.have.been.called
        })
      })

      describe('from cache in docker', () => {
        beforeEach(async ctx => {
          ctx.CommandRunner.canRunSyncTeXInOutputDir.returns(true)
          ctx.Settings.path.synctexBaseDir
            .withArgs(`${ctx.projectId}-${ctx.userId}`)
            .returns('/compile')

          const errNotFound = new Error()
          errNotFound.code = 'ENOENT'
          const buildsDir = `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}/${ctx.OutputCacheManager.CACHE_SUBDIR}`
          ctx.restoredBuildId = `00000000-0000-0000-0000-000000000000-${ctx.buildId}`
          ctx.outputDir = `${buildsDir}/${ctx.restoredBuildId}`
          ctx.fsPromises.stat
            .withArgs(`${buildsDir}/${ctx.buildId}`)
            .rejects(errNotFound)
          const filename = Path.join(ctx.outputDir, 'output.synctex.gz')
          ctx.fsPromises.stat
            .withArgs(ctx.outputDir)
            .onFirstCall()
            .rejects(errNotFound)
          ctx.fsPromises.stat
            .withArgs(ctx.outputDir)
            .onSecondCall()
            .resolves(ctx.dirStats)
          ctx.fsPromises.stat.withArgs(filename).resolves(ctx.fileStats)
          ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache.resolves(
            true
          )
          ctx.result = await ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.line,
            ctx.column,
            {
              imageName: 'image',
              editorId: '00000000-0000-0000-0000-000000000000',
              buildId: ctx.buildId,
              compileFromClsiCache: true,
            }
          )
        })

        it('should run in output dir', ctx => {
          const outputFilePath = '/compile/output.pdf'
          const inputFilePath = `/compile/${ctx.filename}`
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'view',
              '-i',
              `${ctx.line}:${ctx.column}:${inputFilePath}`,
              '-o',
              outputFilePath,
            ],
            ctx.outputDir,
            'image',
            60000,
            {},
            'synctex-output'
          )
        })

        it('should return the parsed output', ctx => {
          expect(ctx.result).to.deep.equal({
            codePositions: ctx.records,
            downloadedFromCache: true,
          })
        })

        it('should record the downloaded build', ctx => {
          expect(
            ctx.OutputCacheManager.promises.addRestoredBuildUnqueued
          ).to.have.been.calledWith(
            `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}`,
            ctx.restoredBuildId
          )
        })

        it('should download into a dir of its own, named like in clsi-cache', ctx => {
          expect(
            ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache
          ).to.have.been.calledWith(
            ctx.projectId,
            ctx.userId,
            '00000000-0000-0000-0000-000000000000',
            ctx.buildId,
            ctx.outputDir
          )
        })

        it('should not record a use of the compile', ctx => {
          expect(ctx.CompileState.recordUse).not.to.have.been.called
        })
      })

      describe('from cache in docker, without an editorId', () => {
        beforeEach(async ctx => {
          ctx.CommandRunner.canRunSyncTeXInOutputDir.returns(true)
          const errNotFound = new Error()
          errNotFound.code = 'ENOENT'
          ctx.fsPromises.stat
            .withArgs(
              `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}/${ctx.OutputCacheManager.CACHE_SUBDIR}/${ctx.buildId}`
            )
            .rejects(errNotFound)
          ctx.error = await ctx.CompileManager.promises
            .syncFromCode(
              ctx.projectId,
              ctx.userId,
              ctx.filename,
              ctx.line,
              ctx.column,
              {
                imageName: 'image',
                buildId: ctx.buildId,
                compileFromClsiCache: true,
              }
            )
            .catch(err => err)
        })

        it('should not find the synctex file', ctx => {
          expect(ctx.error).to.have.property('name', 'NotFoundError')
        })

        it('should not download', ctx => {
          expect(ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache)
            .not.to.have.been.called
          expect(ctx.OutputCacheManager.promises.addRestoredBuildUnqueued).not
            .to.have.been.called
        })
      })

      describe('from a saved build in docker', () => {
        beforeEach(async ctx => {
          ctx.CommandRunner.canRunSyncTeXInOutputDir.returns(true)
          ctx.outputDir = `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}/${ctx.OutputCacheManager.CACHE_SUBDIR}/${ctx.buildId}`
          ctx.fsPromises.stat.withArgs(ctx.outputDir).resolves(ctx.dirStats)
          for (const file of ['output.synctex.gz', 'output.log']) {
            ctx.fsPromises.stat
              .withArgs(Path.join(ctx.outputDir, file))
              .resolves(ctx.fileStats)
          }
          ctx.result = await ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.line,
            ctx.column,
            {
              imageName: 'image',
              editorId: '00000000-0000-0000-0000-000000000000',
              buildId: ctx.buildId,
              compileFromClsiCache: true,
            }
          )
        })

        it('should run in the saved build', ctx => {
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            sinon.match.array,
            ctx.outputDir
          )
          expect(ctx.result.downloadedFromCache).to.equal(false)
        })

        it('should not download', ctx => {
          expect(ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache)
            .not.to.have.been.called
          expect(ctx.OutputCacheManager.promises.addRestoredBuildUnqueued).not
            .to.have.been.called
        })
      })

      describe('from a restored build in docker', () => {
        beforeEach(async ctx => {
          ctx.CommandRunner.canRunSyncTeXInOutputDir.returns(true)
          const errNotFound = new Error()
          errNotFound.code = 'ENOENT'
          const buildsDir = `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}/${ctx.OutputCacheManager.CACHE_SUBDIR}`
          ctx.fsPromises.stat
            .withArgs(`${buildsDir}/${ctx.buildId}`)
            .rejects(errNotFound)
          ctx.outputDir = `${buildsDir}/00000000-0000-0000-0000-000000000000-${ctx.buildId}`
          ctx.fsPromises.stat.withArgs(ctx.outputDir).resolves(ctx.dirStats)
          ctx.fsPromises.stat
            .withArgs(Path.join(ctx.outputDir, 'output.synctex.gz'))
            .resolves(ctx.fileStats)
          ctx.fsPromises.stat
            .withArgs(Path.join(ctx.outputDir, 'output.log'))
            .rejects(errNotFound)
          ctx.result = await ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.line,
            ctx.column,
            {
              imageName: 'image',
              editorId: '00000000-0000-0000-0000-000000000000',
              buildId: ctx.buildId,
              compileFromClsiCache: true,
            }
          )
        })

        it('should run in the restored build', ctx => {
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            sinon.match.array,
            ctx.outputDir
          )
          expect(ctx.result.downloadedFromCache).to.equal(true)
        })

        it('should not download again', ctx => {
          expect(ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache)
            .not.to.have.been.called
          expect(ctx.OutputCacheManager.promises.addRestoredBuildUnqueued).not
            .to.have.been.called
        })
      })

      describe('from cache in the compile dir, failing the download', () => {
        beforeEach(async ctx => {
          const errNotFound = new Error()
          errNotFound.code = 'ENOENT'
          ctx.fsPromises.stat.withArgs(ctx.compileDir).rejects(errNotFound)
          ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache.rejects(
            new Error('stream failed')
          )
          ctx.error = await ctx.CompileManager.promises
            .syncFromCode(
              ctx.projectId,
              ctx.userId,
              ctx.filename,
              ctx.line,
              ctx.column,
              {
                imageName: 'image',
                editorId: '00000000-0000-0000-0000-000000000000',
                buildId: ctx.buildId,
                compileFromClsiCache: true,
              }
            )
            .catch(err => err)
        })

        it('should not find the synctex file', ctx => {
          expect(ctx.error).to.have.property('name', 'NotFoundError')
        })

        it('should record the use of the compile', ctx => {
          // The download may have made the compile dir.
          expect(ctx.CompileState.recordUse).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`
          )
          expect(ctx.OutputCacheManager.promises.addRestoredBuildUnqueued).not
            .to.have.been.called
        })
      })

      describe('from cache in docker, failing the download', () => {
        beforeEach(async ctx => {
          ctx.CommandRunner.canRunSyncTeXInOutputDir.returns(true)
          const errNotFound = new Error()
          errNotFound.code = 'ENOENT'
          const buildsDir = `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}/${ctx.OutputCacheManager.CACHE_SUBDIR}`
          ctx.fsPromises.stat
            .withArgs(`${buildsDir}/${ctx.buildId}`)
            .rejects(errNotFound)
          ctx.fsPromises.stat
            .withArgs(
              `${buildsDir}/00000000-0000-0000-0000-000000000000-${ctx.buildId}`
            )
            .rejects(errNotFound)
          ctx.CLSICacheHandler.downloadOutputDotSynctexFromCompileCache.rejects(
            new Error('stream failed')
          )
          ctx.error = await ctx.CompileManager.promises
            .syncFromCode(
              ctx.projectId,
              ctx.userId,
              ctx.filename,
              ctx.line,
              ctx.column,
              {
                imageName: 'image',
                editorId: '00000000-0000-0000-0000-000000000000',
                buildId: ctx.buildId,
                compileFromClsiCache: true,
              }
            )
            .catch(err => err)
        })

        it('should not find the synctex file', ctx => {
          expect(ctx.error).to.have.property('name', 'NotFoundError')
        })

        it('should record the build of the download', ctx => {
          // The download may have made the build dir.
          expect(
            ctx.OutputCacheManager.promises.addRestoredBuildUnqueued
          ).to.have.been.calledWith(
            `${ctx.outputBaseDir}/${ctx.projectId}-${ctx.userId}`,
            `00000000-0000-0000-0000-000000000000-${ctx.buildId}`
          )
        })
      })

      describe('with a custom imageName', () => {
        const customImageName = 'foo/bar:tag-0'
        beforeEach(async ctx => {
          await ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.line,
            ctx.column,
            { imageName: customImageName }
          )
        })

        it('should execute the synctex binary in a custom docker image', ctx => {
          const outputFilePath = `${ctx.compileDir}/output.pdf`
          const inputFilePath = `${ctx.compileDir}/${ctx.filename}`
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'view',
              '-i',
              `${ctx.line}:${ctx.column}:${inputFilePath}`,
              '-o',
              outputFilePath,
            ],
            ctx.compileDir,
            customImageName,
            60000,
            {},
            'synctex'
          )
        })
      })
    })

    describe('syncFromPdf', () => {
      beforeEach(ctx => {
        ctx.records = [{ file: 'main.tex', line: 1, column: 1 }]
        ctx.SynctexOutputParser.parseEditOutput
          .withArgs(ctx.commandOutput, ctx.compileDir)
          .returns(ctx.records)
      })

      describe('normal case', () => {
        beforeEach(async ctx => {
          ctx.result = await ctx.CompileManager.promises.syncFromPdf(
            ctx.projectId,
            ctx.userId,
            ctx.page,
            ctx.h,
            ctx.v,
            { imageName: '' }
          )
        })

        it('should execute the synctex binary', ctx => {
          const outputFilePath = `${ctx.compileDir}/output.pdf`
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'edit',
              '-o',
              `${ctx.page}:${ctx.h}:${ctx.v}:${outputFilePath}`,
            ],
            ctx.compileDir,
            ctx.Settings.clsi.docker.image,
            60000,
            {}
          )
        })

        it('should return the parsed output', ctx => {
          expect(ctx.result).to.deep.equal({
            pdfPositions: ctx.records,
            downloadedFromCache: false,
          })
        })
      })

      describe('with a custom imageName', () => {
        const customImageName = 'foo/bar:tag-1'
        beforeEach(async ctx => {
          await ctx.CompileManager.promises.syncFromPdf(
            ctx.projectId,
            ctx.userId,
            ctx.page,
            ctx.h,
            ctx.v,
            { imageName: customImageName }
          )
        })

        it('should execute the synctex binary in a custom docker image', ctx => {
          const outputFilePath = `${ctx.compileDir}/output.pdf`
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'edit',
              '-o',
              `${ctx.page}:${ctx.h}:${ctx.v}:${outputFilePath}`,
            ],
            ctx.compileDir,
            customImageName,
            60000,
            {}
          )
        })
      })
    })
  })

  describe('wordcount', () => {
    beforeEach(async ctx => {
      ctx.timeout = 60 * 1000
      ctx.filename = 'main.tex'
      ctx.image = 'example.com/image'

      ctx.result = await ctx.CompileManager.promises.wordcount(
        ctx.projectId,
        ctx.userId,
        ctx.filename,
        ctx.image
      )
    })

    it('should run the texcount command', ctx => {
      ctx.filePath = `$COMPILE_DIR/${ctx.filename}`
      ctx.command = ['texcount', '-nocol', '-inc', ctx.filePath]

      expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
        `${ctx.projectId}-${ctx.userId}`,
        ctx.command,
        ctx.compileDir,
        ctx.image,
        ctx.timeout,
        {}
      )
    })

    it('should return the parsed output', ctx => {
      expect(ctx.result).to.deep.equal({
        encode: 'ascii',
        textWords: 2,
        headWords: 0,
        outside: 0,
        headers: 0,
        elements: 0,
        mathInline: 0,
        mathDisplay: 0,
        errors: 0,
        messages: '',
      })
    })

    it('should not sync resources without a request', async ctx => {
      expect(ctx.ResourceWriter.promises.syncResourcesToDisk).not.to.have.been
        .called
      expect(ctx.LockManager.acquire).not.to.have.been.called
    })
  })

  describe('wordcount with a request', () => {
    beforeEach(ctx => {
      ctx.filename = 'main.tex'
      ctx.image = 'example.com/image'
      ctx.filePath = Path.join(ctx.compileDir, ctx.filename)
      ctx.request = { project_id: ctx.projectId, resources: ctx.resources }
    })

    describe('normally', () => {
      beforeEach(async ctx => {
        await ctx.CompileManager.promises.wordcount(
          ctx.projectId,
          ctx.userId,
          ctx.filename,
          ctx.image,
          ctx.request
        )
      })

      it('should sync the resources to the compile dir', ctx => {
        expect(
          ctx.ResourceWriter.promises.syncResourcesToDisk
        ).to.have.been.calledWith(ctx.request, ctx.compileDir)
      })

      it('should hold the compile dir lock while syncing', ctx => {
        expect(ctx.LockManager.acquire).to.have.been.calledWith(ctx.compileDir)
        expect(ctx.lock.release).to.have.been.called
      })

      it('should run the texcount command afterwards', ctx => {
        expect(ctx.CommandRunner.promises.run).to.have.been.called
      })

      it('should not restore the clsi cache for an existing compile dir', ctx => {
        expect(ctx.CLSICacheHandler.downloadLatestCompileCache).not.to.have.been
          .called
      })
    })

    describe('when this request creates the compile dir', () => {
      beforeEach(async ctx => {
        // fsPromises.mkdir resolves the path only when it created the directory
        ctx.fsPromises.mkdir.withArgs(ctx.compileDir).resolves(ctx.compileDir)
        ctx.request.compileFromClsiCache = true

        await ctx.CompileManager.promises.wordcount(
          ctx.projectId,
          ctx.userId,
          ctx.filename,
          ctx.image,
          ctx.request
        )
      })

      it('should restore the cached outputs before syncing', ctx => {
        expect(
          ctx.CLSICacheHandler.downloadLatestCompileCache
        ).to.have.been.calledWith(ctx.projectId, ctx.userId, ctx.compileDir)
        expect(
          ctx.CLSICacheHandler.downloadLatestCompileCache
        ).to.have.been.calledBefore(
          ctx.ResourceWriter.promises.syncResourcesToDisk
        )
      })

      it('should still count when the cache restore fails', async ctx => {
        ctx.CLSICacheHandler.downloadLatestCompileCache.rejects(
          new Error('clsi-cache is down')
        )
        await ctx.CompileManager.promises.wordcount(
          ctx.projectId,
          ctx.userId,
          ctx.filename,
          ctx.image,
          ctx.request
        )
        expect(ctx.CommandRunner.promises.run).to.have.been.called
      })
    })

    describe('when a cleanup removes the compile dir meanwhile', () => {
      beforeEach(async ctx => {
        ctx.LockManager.acquire.callsFake(async () => {
          // fsPromises.mkdir resolves the path only when it created the dir
          ctx.fsPromises.mkdir.withArgs(ctx.compileDir).resolves(ctx.compileDir)
          return ctx.lock
        })
        ctx.request.compileFromClsiCache = true

        await ctx.CompileManager.promises.wordcount(
          ctx.projectId,
          ctx.userId,
          ctx.filename,
          ctx.image,
          ctx.request
        )
      })

      it('should restore the cached outputs into the new dir', ctx => {
        expect(
          ctx.CLSICacheHandler.downloadLatestCompileCache
        ).to.have.been.calledWith(ctx.projectId, ctx.userId, ctx.compileDir)
      })
    })

    describe('when the request is a compile from history', () => {
      beforeEach(async ctx => {
        ctx.request.isCompileFromHistory = true

        await ctx.CompileManager.promises.wordcount(
          ctx.projectId,
          ctx.userId,
          ctx.filename,
          ctx.image,
          ctx.request
        )
      })

      it('should sync via the history resource writer', ctx => {
        expect(
          ctx.HistoryResourceWriter.syncResourcesToDisk
        ).to.have.been.calledWith(
          ctx.projectId,
          ctx.userId,
          ctx.request,
          ctx.compileDir
        )
        expect(ctx.ResourceWriter.promises.syncResourcesToDisk).not.to.have.been
          .called
      })
    })

    describe('when a compile is in progress', () => {
      beforeEach(ctx => {
        ctx.LockManager.acquire.throws(new Error('compile in progress'))
      })

      it('should not run the texcount command', async ctx => {
        await expect(
          ctx.CompileManager.promises.wordcount(
            ctx.projectId,
            ctx.userId,
            ctx.filename,
            ctx.image,
            ctx.request
          )
        ).to.be.rejectedWith('compile in progress')
        expect(ctx.CommandRunner.promises.run).not.to.have.been.called
      })
    })
  })

  describe('module hooks', () => {
    beforeEach(async ctx => {
      ctx.Modules = (await import('../../../app/js/Modules.js')).default
      ctx.apply = sinon
        .stub(ctx.Modules, 'apply')
        .callsFake(async (hook, value) => value)
      ctx.notify = sinon.stub(ctx.Modules, 'notify').resolves()
    })

    afterEach(ctx => {
      ctx.apply.restore()
      ctx.notify.restore()
    })

    describe('during a compile', () => {
      beforeEach(ctx => {
        ctx.request = {
          resources: ctx.resources,
          rootResourcePath: 'main.tex',
          project_id: ctx.projectId,
          user_id: ctx.userId,
          compiler: 'pdflatex',
          timeout: 42000,
          imageName: 'example.com/image',
          flags: [],
          compileGroup: 'compile-group',
          stopOnFirstError: false,
          metricsOpts: { path: 'clsi-perf' },
        }
        ctx.stats = {}
      })

      const compile = ctx =>
        ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          ctx.stats,
          {},
          ctx.signal
        )

      it('should pass the image and its environment through compileImage', async ctx => {
        await compile(ctx)
        expect(ctx.apply).to.have.been.calledWith(
          'compileImage',
          { imageName: 'example.com/image', env: {} },
          { request: ctx.request }
        )
      })

      it('should compile on the image a module returns, with its environment', async ctx => {
        ctx.apply.withArgs('compileImage').resolves({
          imageName: 'example.com/image.variant',
          env: { VARIANT: '1' },
        })
        await compile(ctx)
        const { image, environment } =
          ctx.LatexRunner.promises.runLatex.args[0][1]
        expect(image).to.equal('example.com/image.variant')
        expect(environment).to.have.property('VARIANT', '1')
        expect(ctx.request.runImageName).to.equal('example.com/image.variant')
        expect(ctx.request.imageName).to.equal('example.com/image')
      })

      it('should pass the environment through compileEnvironment', async ctx => {
        await compile(ctx)
        expect(ctx.apply).to.have.been.calledWith(
          'compileEnvironment',
          sinon.match({ OVERLEAF_PROJECT_ID: ctx.projectId }),
          { request: ctx.request, compileDir: ctx.compileDir }
        )
      })

      it('should run LaTeX with the environment a module returns', async ctx => {
        ctx.apply
          .withArgs('compileEnvironment')
          .resolves({ FROM_MODULE: 'yes' })
        await compile(ctx)
        expect(
          ctx.LatexRunner.promises.runLatex.args[0][1].environment
        ).to.deep.equal({ FROM_MODULE: 'yes' })
      })

      it('should pass the options through latexOptions', async ctx => {
        await compile(ctx)
        expect(ctx.apply).to.have.been.calledWith(
          'latexOptions',
          sinon.match({
            directory: ctx.compileDir,
            mainFile: 'main.tex',
            compiler: 'pdflatex',
          }),
          { request: ctx.request, env: sinon.match.object }
        )
      })

      it('should run LaTeX with the options a module returns', async ctx => {
        ctx.apply.withArgs('latexOptions').resolves({ directory: '/other' })
        await compile(ctx)
        expect(ctx.LatexRunner.promises.runLatex).to.have.been.calledWith(
          `${ctx.projectId}-${ctx.userId}`,
          { directory: '/other' }
        )
      })

      it('should pass the compile dir through computedCompileDir', async ctx => {
        await compile(ctx)
        expect(ctx.apply).to.have.been.calledWith(
          'computedCompileDir',
          ctx.compileDir,
          {
            request: ctx.request,
            stats: ctx.stats,
            compileName: `${ctx.projectId}-${ctx.userId}`,
          }
        )
      })

      it('should collect the output files from the directory a module returns', async ctx => {
        ctx.apply.withArgs('computedCompileDir').resolves('/redirected')
        await compile(ctx)
        expect(
          ctx.OutputFileFinder.promises.findOutputFiles
        ).to.have.been.calledWith(ctx.resources, '/redirected')
        expect(
          ctx.OutputCacheManager.promises.saveOutputFiles.args[0][2]
        ).to.equal('/redirected')
      })

      it('should pass the saved build through outputFilesSaved', async ctx => {
        await compile(ctx)
        expect(ctx.apply).to.have.been.calledWith(
          'outputFilesSaved',
          ctx.buildFiles,
          {
            request: ctx.request,
            stats: ctx.stats,
            buildId: ctx.buildId,
            buildDir: Path.join(
              ctx.outputDir,
              ctx.OutputCacheManager.CACHE_SUBDIR,
              ctx.buildId
            ),
          }
        )
      })

      it('should notify compileMetrics with the stats and timings', async ctx => {
        ctx.request.metricsOpts.path = 'compile'
        const timings = {}
        await ctx.CompileManager.promises.doCompileWithLock(
          ctx.request,
          ctx.stats,
          timings,
          ctx.signal
        )
        expect(ctx.notify).to.have.been.calledWith('compileMetrics', {
          request: ctx.request,
          stats: ctx.stats,
          timings,
          status: 'success',
          compileName: `${ctx.projectId}-${ctx.userId}`,
        })
      })

      it('should not notify compileMetrics for a request excluded from metrics', async ctx => {
        await compile(ctx)
        expect(ctx.notify).not.to.have.been.calledWith('compileMetrics')
      })

      describe('when the compile is terminated after a module redirected the run', () => {
        beforeEach(async ctx => {
          ctx.apply.withArgs('computedCompileDir').resolves('/redirected')
          ctx.fsPromises.lstat.withArgs('/redirected').resolves(ctx.dirStats)
          const error = new Error('timed out!')
          error.timedout = true
          ctx.LatexRunner.promises.runLatex.rejects(error)
          const result = await compile(ctx)
          expect(result.status).to.equal('timedout')
        })

        it('should remove the files of the redirected run and leave the compile dir alone', ctx => {
          for (const { path } of ctx.buildFiles) {
            expect(ctx.fsPromises.unlink).to.have.been.calledWith(
              '/redirected/' + path
            )
          }
          expect(ctx.fsPromises.rmdir).to.have.been.calledOnceWith(
            '/redirected'
          )
          expect(ctx.fsPromises.rm).not.to.have.been.called
          expect(ctx.notify).not.to.have.been.calledWith('compileDirRemoved')
        })
      })

      it('should notify compileDirRemoved when a terminated compile clears the project', async ctx => {
        const error = new Error('timed out!')
        error.timedout = true
        ctx.LatexRunner.promises.runLatex.rejects(error)
        const result = await compile(ctx)
        expect(result.status).to.equal('timedout')
        expect(ctx.notify).to.have.been.calledWith('compileDirRemoved', {
          compileName: `${ctx.projectId}-${ctx.userId}`,
        })
      })

      describe('when the build is offered to the clsi-cache', () => {
        beforeEach(ctx => {
          ctx.applySync = sinon
            .stub(ctx.Modules, 'applySync')
            .callsFake((hook, value) => value)
          ctx.request.editorId = 'editor-id'
          ctx.request.populateClsiCache = true
          ctx.OutputCacheManager.promises.saveOutputFiles.resolves({
            outputFiles: [
              { path: 'output.pdf', type: 'pdf', size: 1337, build: 'b1' },
            ],
            buildId: 'b1',
          })
        })

        afterEach(ctx => {
          ctx.applySync.restore()
        })

        it('should pass the options recorded with the build through compileCacheOptions', async ctx => {
          ctx.request.isCompileFromHistory = true
          ctx.HistoryResourceWriter.syncResourcesToDisk.resolves({
            resourceList: ctx.resources,
            baseHistoryVersion: 42,
          })
          await compile(ctx)
          expect(ctx.applySync).to.have.been.calledWith(
            'compileCacheOptions',
            {
              compiler: 'pdflatex',
              draft: undefined,
              png2pdf: undefined,
              imageName: 'image',
              rootResourcePath: 'main.tex',
              stopOnFirstError: false,
              baseHistoryVersion: 42,
            },
            { request: ctx.request }
          )
        })

        it('should record the options a module returns with the build', async ctx => {
          ctx.applySync
            .withArgs('compileCacheOptions')
            .returns({ compiler: 'from-module' })
          await compile(ctx)
          expect(
            ctx.CLSICacheHandler.notifyCLSICacheAboutBuild.args[0][0].options
          ).to.deep.equal({ compiler: 'from-module' })
        })

        it('should answer with the shard that took the build', async ctx => {
          ctx.CLSICacheHandler.notifyCLSICacheAboutBuild.returns('shard-1')
          const result = await compile(ctx)
          expect(result.clsiCacheShard).to.equal('shard-1')
        })

        it('should skip the cache notification when compileCacheOptions fails', async ctx => {
          ctx.applySync
            .withArgs('compileCacheOptions')
            .throws(new Error('bad module'))
          const result = await compile(ctx)
          expect(result.status).to.equal('success')
          expect(ctx.CLSICacheHandler.notifyCLSICacheAboutBuild).not.to.have
            .been.called
        })
      })

      it('should return the output files a module returns', async ctx => {
        ctx.apply
          .withArgs('outputFilesSaved')
          .resolves([{ path: 'from-module.pdf' }])
        const result = await compile(ctx)
        expect(result.outputFiles.map(file => file.path)).to.deep.equal([
          'from-module.pdf',
        ])
      })
    })

    describe('when syncing', () => {
      describe('syncFromCode', () => {
        beforeEach(async ctx => {
          ctx.records = [{ page: 1, h: 2, v: 3, width: 4, height: 5 }]
          ctx.SynctexOutputParser.parseViewOutput.returns(ctx.records)
        })

        const sync = ctx =>
          ctx.CompileManager.promises.syncFromCode(
            ctx.projectId,
            ctx.userId,
            'main.tex',
            5,
            3,
            ''
          )

        it('should pass the positions through syncFromCodePositions', async ctx => {
          await sync(ctx)
          expect(ctx.apply).to.have.been.calledWith(
            'syncFromCodePositions',
            ctx.records,
            sinon.match({
              directory: ctx.compileDir,
              viewPositions: sinon.match.func,
              logContext: sinon.match({ projectId: ctx.projectId }),
            })
          )
        })

        it('should return the positions a module returns', async ctx => {
          const positions = [{ page: 9, h: 1, v: 1, width: 1, height: 1 }]
          ctx.apply.withArgs('syncFromCodePositions').resolves(positions)
          const result = await sync(ctx)
          expect(result.codePositions).to.equal(positions)
        })

        it('should let a module look the position up in another PDF', async ctx => {
          let viewPositions
          ctx.apply
            .withArgs('syncFromCodePositions')
            .callsFake(async (hook, value, context) => {
              viewPositions = context.viewPositions
              return value
            })
          await sync(ctx)
          ctx.CommandRunner.promises.run.resetHistory()
          expect(await viewPositions('other.pdf')).to.equal(ctx.records)
          expect(ctx.CommandRunner.promises.run).to.have.been.calledWith(
            `${ctx.projectId}-${ctx.userId}`,
            [
              'synctex',
              'view',
              '-i',
              `5:3:${ctx.compileDir}/main.tex`,
              '-o',
              `${ctx.compileDir}/other.pdf`,
            ]
          )
        })
      })

      describe('syncFromPdf', () => {
        beforeEach(ctx => {
          ctx.SynctexOutputParser.parseEditOutput.returns([])
        })

        const sync = ctx =>
          ctx.CompileManager.promises.syncFromPdf(
            ctx.projectId,
            ctx.userId,
            1,
            42.23,
            87.56,
            { imageName: '' }
          )

        it('should pass the file name through syncFromPdfFile', async ctx => {
          await sync(ctx)
          expect(ctx.apply).to.have.been.calledWith(
            'syncFromPdfFile',
            'output.pdf',
            { directory: ctx.compileDir, page: 1 }
          )
        })

        it('should run synctex on the file a module returns', async ctx => {
          ctx.apply.withArgs('syncFromPdfFile').resolves('other.pdf')
          await sync(ctx)
          expect(ctx.CommandRunner.promises.run.args[0][1]).to.deep.equal([
            'synctex',
            'edit',
            '-o',
            `1:42.23:87.56:${ctx.compileDir}/other.pdf`,
          ])
        })
      })
    })
  })
})
