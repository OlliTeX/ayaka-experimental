import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'
import sinon from 'sinon'
import fs from 'node:fs'
import path from 'node:path'

const MODULE_PATH = path.join(
  import.meta.dirname,
  '../../../app/js/LatexRunner'
)

describe('LatexRunner', () => {
  beforeEach(async ctx => {
    ctx.Settings = {
      docker: {
        socketPath: '/var/run/docker.sock',
      },
    }
    ctx.commandRunnerOutput = {
      stdout: 'this is stdout',
      stderr: 'this is stderr',
    }
    ctx.CommandRunner = {
      run: sinon.stub().yields(null, ctx.commandRunnerOutput),
    }
    ctx.fs = {
      writeFile: sinon.stub().yields(),
      unlink: sinon
        .stub()
        .yields(new Error('ENOENT: no such file or directory, unlink ...')),
    }

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.Settings,
    }))

    vi.doMock('../../../app/js/CommandRunner', () => ({
      default: ctx.CommandRunner,
    }))

    vi.doMock('fs', () => ({
      default: ctx.fs,
    }))

    ctx.SafeReader = {
      resolveBeneath: sinon
        .stub()
        .callsFake((root, relPath, cb) => cb(null, path.join(root, relPath))),
    }
    vi.doMock('../../../app/js/SafeReader', () => ({
      default: ctx.SafeReader,
    }))

    ctx.LatexRunner = (await import(MODULE_PATH)).default

    ctx.directory = '/local/compile/directory'
    ctx.mainFile = 'main-file.tex'
    ctx.compiler = 'pdflatex'
    ctx.image = 'example.com/image'
    ctx.compileGroup = 'compile-group'
    ctx.callback = sinon.stub()
    ctx.project_id = 'project-id-123'
    ctx.env = { foo: '123' }
    ctx.timeout = 42000
    ctx.flags = []
    ctx.stopOnFirstError = false
    ctx.stats = {}
    ctx.timings = {}

    ctx.call = function (callback) {
      this.LatexRunner.runLatex(
        this.project_id,
        {
          directory: this.directory,
          mainFile: this.mainFile,
          compiler: this.compiler,
          timeout: this.timeout,
          image: this.image,
          environment: this.env,
          compileGroup: this.compileGroup,
          flags: this.flags,
          stopOnFirstError: this.stopOnFirstError,
          timings: this.timings,
          stats: this.stats,
        },
        callback
      )
    }
  })

  describe('runLatex', () => {
    describe('normally', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should run the latex command', ctx => {
        ctx.CommandRunner.run.should.have.been.calledWith(
          ctx.project_id,
          [
            'latexmk',
            '-cd',
            '-jobname=output',
            '-auxdir=$COMPILE_DIR',
            '-outdir=$COMPILE_DIR',
            '-synctex=1',
            '-interaction=batchmode',
            '-time',
            '-f',
            '-pdf',
            '$COMPILE_DIR/main-file.tex',
          ],
          ctx.directory,
          ctx.image,
          ctx.timeout,
          ctx.env,
          ctx.compileGroup
        )
      })

      it('should record the stdout and stderr', ctx => {
        ctx.fs.writeFile.should.have.been.calledWith(
          ctx.directory + '/' + 'output.stdout',
          'this is stdout',
          { flag: 'wx' }
        )
        ctx.fs.writeFile.should.have.been.calledWith(
          ctx.directory + '/' + 'output.stderr',
          'this is stderr',
          { flag: 'wx' }
        )
        ctx.fs.unlink.should.have.been.calledWith(
          ctx.directory + '/' + 'output.stdout'
        )
        ctx.fs.unlink.should.have.been.calledWith(
          ctx.directory + '/' + 'output.stderr'
        )
      })

      it('should not record cpu metrics', ctx => {
        expect(ctx.timings['cpu-percent']).to.not.exist
        expect(ctx.timings['cpu-time']).to.not.exist
        expect(ctx.timings['sys-time']).to.not.exist
        expect(ctx.timings['max-rss']).to.not.exist
      })
    })

    describe('with a latexmkCommandPrefix setting', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.Settings.clsi = {
            latexmkCommandPrefix: ['/usr/bin/time', '-v'],
          }
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should prefix the latexmk command', ctx => {
        ctx.CommandRunner.run.should.have.been.calledWith(ctx.project_id, [
          '/usr/bin/time',
          '-v',
          'latexmk',
          '-cd',
          '-jobname=output',
          '-auxdir=$COMPILE_DIR',
          '-outdir=$COMPILE_DIR',
          '-synctex=1',
          '-interaction=batchmode',
          '-time',
          '-f',
          '-pdf',
          '$COMPILE_DIR/main-file.tex',
        ])
      })
    })

    describe('with a different compiler', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.compiler = 'lualatex'
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should set the appropriate latexmk flag', ctx => {
        ctx.CommandRunner.run.should.have.been.calledWith(ctx.project_id, [
          'latexmk',
          '-cd',
          '-jobname=output',
          '-auxdir=$COMPILE_DIR',
          '-outdir=$COMPILE_DIR',
          '-synctex=1',
          '-interaction=batchmode',
          '-time',
          '-f',
          '-lualatex',
          '$COMPILE_DIR/main-file.tex',
        ])
      })
    })

    describe('with time -v', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.commandRunnerOutput.stderr =
            '\tCommand being timed: "sh -c timeout 1 yes > /dev/null"\n' +
            '\tUser time (seconds): 0.28\n' +
            '\tSystem time (seconds): 0.70\n' +
            '\tPercent of CPU this job got: 98%\n' +
            '\tMaximum resident set size (kbytes): 2432\n'
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should record cpu metrics', ctx => {
        expect(ctx.timings['cpu-percent']).to.equal(98)
        expect(ctx.timings['cpu-time']).to.equal(0.28)
        expect(ctx.timings['sys-time']).to.equal(0.7)
        expect(ctx.timings['max-rss']).to.equal(2432)
      })
    })

    describe('with an .Rtex main file', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.mainFile = 'main-file.Rtex'
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should run the latex command on the equivalent .tex file', ctx => {
        const command = ctx.CommandRunner.run.args[0][1]
        const mainFile = command.slice(-1)[0]
        mainFile.should.equal('$COMPILE_DIR/main-file.tex')
      })
    })

    describe('with a flags option', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.flags = ['-shell-restricted', '-halt-on-error']
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should include the flags in the command', ctx => {
        const command = ctx.CommandRunner.run.args[0][1]
        const flags = command.filter(
          arg => arg === '-shell-restricted' || arg === '-halt-on-error'
        )
        flags.length.should.equal(2)
        flags[0].should.equal('-shell-restricted')
        flags[1].should.equal('-halt-on-error')
      })
    })

    describe('with the stopOnFirstError option', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.stopOnFirstError = true
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should set the appropriate flags', ctx => {
        ctx.CommandRunner.run.should.have.been.calledWith(ctx.project_id, [
          'latexmk',
          '-cd',
          '-jobname=output',
          '-auxdir=$COMPILE_DIR',
          '-outdir=$COMPILE_DIR',
          '-synctex=1',
          '-interaction=batchmode',
          '-time',
          '-halt-on-error',
          '-pdf',
          '$COMPILE_DIR/main-file.tex',
        ])
      })
    })

    describe('with old latexmk timing output', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.commandRunnerOutput.stdout = fs.readFileSync(
            path.join(import.meta.dirname, 'fixtures', 'latexmk1.txt'),
            'utf-8'
          )
          // pass in the `latexmk` property to signal that we want to receive parsed stats
          ctx.stats.latexmk = {}
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should parse latexmk 4.52c (2017) timing information', ctx => {
        expect(ctx.stats.latexmk).to.deep.equal({
          'latexmk-rule-times': [
            { rule: 'makeindex', time_ms: 30 },
            { rule: 'bibtex', time_ms: 40 },
            { rule: 'latex', time_ms: 690 },
            { rule: 'makeindex', time_ms: 40 },
            { rule: 'bibtex', time_ms: 39 },
            { rule: 'latex', time_ms: 750 },
            { rule: 'makeindex', time_ms: 39 },
            { rule: 'bibtex', time_ms: 20 },
            { rule: 'latex', time_ms: 770 },
          ],
          'latexmk-rule-signature':
            'makeindex,bibtex,latex,makeindex,bibtex,latex,makeindex,bibtex,latex',
          'latexmk-rules-run': 9,
          'latexmk-time': { total: 2930 },
          'latexmk-img-times': [],
        })
      })
    })

    describe('with modern latexmk timing output', () => {
      beforeEach(async ctx => {
        await new Promise((resolve, reject) => {
          ctx.commandRunnerOutput.stdout = fs.readFileSync(
            path.join(import.meta.dirname, 'fixtures', 'latexmk2.txt'),
            'utf-8'
          )
          // pass in the `latexmk` property to signal that we want to receive parsed stats
          ctx.stats.latexmk = {}
          ctx.call(err => {
            if (err) reject(err)
            resolve()
          })
        })
      })

      it('should parse latexmk 4.83 (2024) timing information', ctx => {
        expect(ctx.stats.latexmk).to.deep.equal({
          'latexmk-rule-times': [
            { rule: 'latex', time_ms: 1880 },
            { rule: 'makeindex', time_ms: 50 },
            { rule: 'bibtex', time_ms: 50 },
            { rule: 'latex', time_ms: 2180 },
          ],
          'latexmk-rule-signature': 'latex,makeindex,bibtex,latex',
          'latexmk-time': {
            total: 4770,
            invoked: 4160,
            other: 610,
          },
          'latexmk-clock-time': 4870,
          'latexmk-rules-run': 4,
          'latexmk-img-times': [],
        })
      })
    })
  })

  describe('module hooks', () => {
    beforeEach(async ctx => {
      ctx.Modules = (await import('../../../app/js/Modules.js')).default
      ctx.applySync = sinon
        .stub(ctx.Modules, 'applySync')
        .callsFake((hook, value) => value)
      ctx.notifySync = sinon.stub(ctx.Modules, 'notifySync')
      ctx.run = () =>
        new Promise((resolve, reject) => {
          ctx.call(err => (err ? reject(err) : resolve()))
        })
    })

    afterEach(ctx => {
      ctx.applySync.restore()
      ctx.notifySync.restore()
    })

    it('should pass the command and its inputs through latexCommand', async ctx => {
      await ctx.run()
      expect(ctx.applySync).to.have.been.calledWith(
        'latexCommand',
        sinon.match.array.startsWith(['latexmk']),
        {
          mainFile: ctx.mainFile,
          options: sinon.match({
            directory: ctx.directory,
            compiler: 'pdflatex',
          }),
        }
      )
    })

    it('should run the command a module returns', async ctx => {
      ctx.applySync.withArgs('latexCommand').returns(['custom', 'command'])
      await ctx.run()
      expect(ctx.CommandRunner.run).to.have.been.calledWith(ctx.project_id, [
        'custom',
        'command',
      ])
    })

    it('should fail when a module throws from latexCommand', async ctx => {
      ctx.applySync.withArgs('latexCommand').throws(new Error('bad module'))
      await expect(ctx.run()).to.be.rejectedWith('bad module')
      expect(ctx.CommandRunner.run).not.to.have.been.called
    })

    it('should notify latexRunFinished with the output, stats and timings', async ctx => {
      ctx.CommandRunner.run.yields(null, { stdout: 'out', stderr: 'err' })
      await ctx.run()
      expect(ctx.notifySync).to.have.been.calledWith('latexRunFinished', {
        options: sinon.match({ directory: ctx.directory }),
        output: { stdout: 'out', stderr: 'err' },
        stats: ctx.stats,
        timings: ctx.timings,
      })
    })

    it('should not notify latexRunFinished for a run that failed', async ctx => {
      ctx.CommandRunner.run.yields(new Error('failed'))
      await expect(ctx.run()).to.be.rejectedWith('failed')
      expect(ctx.notifySync).not.to.have.been.called
    })

    it('should pass the counted runs and the output through latexRunCounts', async ctx => {
      ctx.CommandRunner.run.yields(null, {
        stdout: 'Run number 1 of rule pdflatex\nLatexmk: Errors',
        stderr: '',
      })
      await ctx.run()
      expect(ctx.applySync).to.have.been.calledWith(
        'latexRunCounts',
        { runs: 1, failed: 1 },
        {
          options: sinon.match({ directory: ctx.directory }),
          output: sinon.match({ stderr: '' }),
        }
      )
    })

    it('should record the counts a module returns', async ctx => {
      ctx.applySync.withArgs('latexRunCounts').returns({ runs: 3, failed: 0 })
      await ctx.run()
      expect(ctx.stats).to.include({
        'latex-runs': 3,
        'latexmk-errors': 0,
        'latex-runs-3': 1,
        'latex-runs-with-errors': 0,
      })
    })

    // like the real CommandRunner, call back from outside runLatex's own
    // call: an exception thrown by a hook must reach the callback, not escape
    // from the runner's callback
    describe('when a hook throws after the run', () => {
      beforeEach(ctx => {
        ctx.escaped = null
        ctx.CommandRunner.run.callsFake((...args) => {
          const done = args[args.length - 1]
          setImmediate(() => {
            try {
              done(null, ctx.commandRunnerOutput)
            } catch (err) {
              ctx.escaped = err
            }
          })
        })
        ctx.finish = () => new Promise(resolve => ctx.call(err => resolve(err)))
      })

      it('should fail through the callback when latexRunCounts throws', async ctx => {
        ctx.applySync.withArgs('latexRunCounts').throws(new Error('bad counts'))
        const err = await ctx.finish()
        expect(err.message).to.equal('bad counts')
        expect(ctx.escaped).to.equal(null)
      })

      it('should fail through the callback when latexRunFinished throws', async ctx => {
        ctx.notifySync
          .withArgs('latexRunFinished')
          .throws(new Error('bad stats'))
        const err = await ctx.finish()
        expect(err.message).to.equal('bad stats')
        expect(ctx.escaped).to.equal(null)
      })

      it('should fail through the callback when latexLogDirectory throws', async ctx => {
        ctx.applySync.withArgs('latexLogDirectory').throws(new Error('bad dir'))
        const err = await ctx.finish()
        expect(err.message).to.equal('bad dir')
        expect(ctx.escaped).to.equal(null)
      })
    })

    it('should pass the directory through latexLogDirectory', async ctx => {
      await ctx.run()
      expect(ctx.applySync).to.have.been.calledWith(
        'latexLogDirectory',
        ctx.directory,
        { options: sinon.match({ directory: ctx.directory }) }
      )
      expect(ctx.fs.writeFile).to.have.been.calledWith(
        ctx.directory + '/output.stdout'
      )
    })

    it('should record the logs in the directory a module returns', async ctx => {
      ctx.applySync
        .withArgs('latexLogDirectory')
        .returns(ctx.directory + '/elsewhere')
      await ctx.run()
      expect(ctx.SafeReader.resolveBeneath).to.have.been.calledWith(
        ctx.directory,
        'elsewhere/output.stdout'
      )
      expect(ctx.fs.writeFile).to.have.been.calledWith(
        ctx.directory + '/elsewhere/output.stdout',
        'this is stdout'
      )
      expect(ctx.fs.writeFile).not.to.have.been.calledWith(
        ctx.directory + '/output.stdout'
      )
    })

    it('should not record the logs when that directory is not a real one', async ctx => {
      ctx.applySync
        .withArgs('latexLogDirectory')
        .returns(ctx.directory + '/elsewhere')
      ctx.SafeReader.resolveBeneath.callsFake((root, relPath, cb) =>
        cb(null, null)
      )
      await ctx.run()
      expect(ctx.fs.unlink).not.to.have.been.called
      expect(ctx.fs.writeFile).not.to.have.been.called
    })
  })
})
