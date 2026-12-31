import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'
import sinon from 'sinon'
import * as Errors from '../../../app/js/Errors.js'
import path from 'node:path'
import { once } from 'node:events'

const modulePath = path.join(import.meta.dirname, '../../../app/js/LockManager')

describe('LockManager', () => {
  beforeEach(async ctx => {
    ctx.key = '/local/compile/directory'
    ctx.clock = sinon.useFakeTimers()

    vi.doMock('@overleaf/metrics', () => ({
      default: (ctx.Metrics = {
        inc: sinon.stub(),
        gauge: sinon.stub(),
      }),
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: (ctx.Settings = {
        compileConcurrencyLimit: 5,
        compileOverloadLimit: 8,
      }),
    }))

    vi.doMock('../../../app/js/Errors', () => ({
      default: (ctx.Erros = Errors),
    }))

    vi.doMock('../../../app/js/RequestParser', () => ({
      default: { MAX_COMPILE_DURATION_MS: 12 * 60 * 1000 },
    }))

    ctx.LockManager = (await import(modulePath)).default
  })

  afterEach(ctx => {
    ctx.clock.restore()
  })

  describe('when the lock is available', () => {
    it('the lock can be acquired', async ctx => {
      const lock = await ctx.LockManager.acquire(ctx.key)
      expect(lock).to.exist
      lock.release()
    })
  })

  describe('after the lock is acquired', () => {
    beforeEach(async ctx => {
      ctx.lock = await ctx.LockManager.acquire(ctx.key)
    })

    afterEach(ctx => {
      if (ctx.lock != null) {
        ctx.lock.release()
      }
    })

    it('records the compiles at once when the lock is released', ctx => {
      ctx.Metrics.gauge.resetHistory()
      ctx.lock.release()
      ctx.lock = null
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'concurrent_compile_requests',
        0
      )
    })

    it('lets a waiter know once the lock is released', async ctx => {
      const lock = ctx.lock
      const changed = once(lock, 'stateChanged')
      lock.release()
      ctx.lock = null
      await changed
      expect(lock.runState).to.equal('released')
    })

    it('tells its waiters of the release as a change of the build', ctx => {
      const changed = sinon.stub()
      ctx.lock.on('stateChanged', changed)
      const lock = ctx.lock
      lock.release()
      ctx.lock = null
      expect(changed).to.have.been.calledOnce
      expect(lock.runState).to.equal('released')
    })

    it("the lock can't be acquired again", async ctx => {
      await expect(ctx.LockManager.acquire(ctx.key)).to.be.rejectedWith(
        Errors.AlreadyCompilingError
      )
    })

    it('another lock can be acquired', async ctx => {
      const lock = await ctx.LockManager.acquire('another key')
      expect(lock).to.exist
      lock.release()
    })

    it('the lock can be acquired again after an expiry period', async ctx => {
      // The expiry time is 12 minutes. Let's wait 15 minutes.
      ctx.clock.tick(15 * 60 * 1000)
      ctx.lock = await ctx.LockManager.acquire(ctx.key)
      expect(ctx.lock).to.exist
    })

    it('the expired lock leaves the lock that took over alone', async ctx => {
      ctx.clock.tick(15 * 60 * 1000)
      const expiredLock = ctx.lock
      ctx.lock = await ctx.LockManager.acquire(ctx.key)
      // the run of the expired lock ends
      expiredLock.release()
      expect(ctx.LockManager.getExistingLock(ctx.key)).to.equal(ctx.lock)
    })

    it('the lock can be acquired again after it was released', async ctx => {
      ctx.lock.release()
      ctx.lock = await ctx.LockManager.acquire(ctx.key)
      expect(ctx.lock).to.exist
    })
  })

  describe('run slots', () => {
    beforeEach(async ctx => {
      ctx.running = []
      for (let i = 0; i < ctx.Settings.compileConcurrencyLimit; i++) {
        const lock = await ctx.LockManager.acquire('running_' + i)
        await lock.queueToRun()
        ctx.running.push(lock)
      }
    })

    it('runs the compiles within the limit once their files are on disk', ctx => {
      for (const lock of ctx.running) {
        expect(lock.runState).to.equal('running')
      }
      expect(ctx.Metrics.inc).not.to.have.been.called
    })

    it('lets a compile sync without a run slot', async ctx => {
      ctx.running[0].release()
      const lock = await ctx.LockManager.acquire('another')
      expect(lock.runState).to.equal('syncing')
    })

    describe('a compile without a free slot', () => {
      beforeEach(async ctx => {
        ctx.waiting = await ctx.LockManager.acquire('waiting')
      })

      it('syncs', ctx => {
        expect(ctx.waiting.runState).to.equal('syncing')
      })

      it('waits to run once its files are on disk', async ctx => {
        let ran = false
        ctx.waiting.queueToRun().then(r => (ran = r))
        await Promise.resolve()
        expect(ran).to.equal(false)
        expect(ctx.waiting.runState).to.equal('waiting')
        expect(ctx.Metrics.inc).to.have.been.calledWith('compile-waits-to-run')
      })

      it('counts the compiles that run and those that sync or wait apart', ctx => {
        ctx.waiting.queueToRun()
        expect(ctx.LockManager.countCompiles()).to.deep.include({
          running: ctx.Settings.compileConcurrencyLimit,
          pending: 1,
        })
      })

      it('runs once a running compile expired and another took over', async ctx => {
        const run = ctx.waiting.queueToRun()
        ctx.clock.tick(15 * 60 * 1000)
        await ctx.LockManager.acquire('running_0')
        expect(await run).to.equal(true)
      })

      it('runs once a running compile is done', async ctx => {
        const run = ctx.waiting.queueToRun()
        ctx.running[0].release()
        expect(await run).to.equal(true)
        expect(ctx.waiting.runState).to.equal('running')
      })

      it('tells the waiters of the build of each change of its run state', async ctx => {
        const states = []
        ctx.waiting.on('stateChanged', () => states.push(ctx.waiting.runState))
        const run = ctx.waiting.queueToRun()
        ctx.running[0].release()
        await run
        ctx.waiting.release()
        expect(states).to.deep.equal(['waiting', 'running', 'released'])
        expect(ctx.waiting.stateVersion).to.equal(3)
      })

      it('tells the waiters of the build once it stops', ctx => {
        const changed = sinon.stub()
        ctx.waiting.on('stateChanged', changed)
        ctx.waiting.stopWaiting()
        expect(changed).to.have.been.calledOnce
      })

      it('counts as waiting to run until it runs', async ctx => {
        const run = ctx.waiting.queueToRun()
        expect(ctx.Metrics.gauge).to.have.been.calledWith(
          'compile_requests_waiting_to_run',
          1
        )
        ctx.Metrics.gauge.resetHistory()
        ctx.running[0].release()
        await run
        expect(ctx.Metrics.gauge).to.have.been.calledWith(
          'compile_requests_waiting_to_run',
          0
        )
      })

      it('runs in the order the compiles finished their sync', async ctx => {
        const later = await ctx.LockManager.acquire('later')
        const laterRun = later.queueToRun()
        const run = ctx.waiting.queueToRun()
        ctx.running[0].release()
        expect(await laterRun).to.equal(true)
        expect(ctx.waiting.runState).to.equal('waiting')
        ctx.running[1].release()
        expect(await run).to.equal(true)
      })

      it('leaves a free slot to a compile that is ready while it syncs', async ctx => {
        const later = await ctx.LockManager.acquire('later')
        const laterRun = later.queueToRun()
        ctx.running[0].release()
        expect(await laterRun).to.equal(true)
        expect(ctx.waiting.runState).to.equal('syncing')
      })

      it('expires a full lock timeout after it starts to run', async ctx => {
        const run = ctx.waiting.queueToRun()
        ctx.clock.tick(10 * 60 * 1000)
        ctx.running[0].release()
        await run
        ctx.clock.tick(10 * 60 * 1000)
        expect(ctx.waiting.isExpired()).to.equal(false)
      })

      it('does not expire while it waits to run', async ctx => {
        const run = ctx.waiting.queueToRun()
        ctx.clock.tick(60 * 60 * 1000)
        expect(ctx.waiting.isExpired()).to.equal(false)
        await expect(ctx.LockManager.acquire('waiting')).to.be.rejectedWith(
          Errors.AlreadyCompilingError
        )
        ctx.running[0].release()
        expect(await run).to.equal(true)
      })

      it('expires a full lock timeout after its sync starts, if the sync hangs', async ctx => {
        ctx.clock.tick(10 * 60 * 1000)
        expect(ctx.waiting.isExpired()).to.equal(false)
        ctx.clock.tick(5 * 60 * 1000)
        expect(ctx.waiting.isExpired()).to.equal(true)
      })

      it('runs no compile when it expired while it syncs and another compile took over', async ctx => {
        ctx.clock.tick(15 * 60 * 1000)
        await ctx.LockManager.acquire('waiting')
        expect(ctx.waiting.runState).to.equal('released')
        expect(await ctx.waiting.queueToRun()).to.equal(false)
      })

      describe('once stopped', () => {
        it('runs no compile', async ctx => {
          const run = ctx.waiting.queueToRun()
          ctx.waiting.stopWaiting()
          expect(await run).to.equal(false)
          expect(ctx.waiting.runState).to.equal('stopped')
        })

        it('runs no compile when stopped while it syncs', async ctx => {
          ctx.waiting.stopWaiting()
          expect(await ctx.waiting.queueToRun()).to.equal(false)
        })

        it('leaves its place in the queue to the next compile', async ctx => {
          ctx.waiting.queueToRun()
          const later = await ctx.LockManager.acquire('later')
          const laterRun = later.queueToRun()
          ctx.waiting.stopWaiting()
          ctx.running[0].release()
          expect(await laterRun).to.equal(true)
        })

        it('counts as neither running nor pending until released', ctx => {
          ctx.waiting.stopWaiting()
          expect(ctx.LockManager.countCompiles()).to.deep.include({
            running: ctx.Settings.compileConcurrencyLimit,
            pending: 0,
          })
        })
      })
    })

    describe('when overloaded', () => {
      beforeEach(async ctx => {
        // 5 running and 3 syncing
        for (let i = 0; i < 3; i++) {
          await ctx.LockManager.acquire('syncing_' + i)
        }
      })

      it('turns away a compile', async ctx => {
        await expect(ctx.LockManager.acquire('another')).to.be.rejectedWith(
          Errors.TooManyCompileRequestsError
        )
        expect(ctx.Metrics.inc).to.have.been.calledWith(
          'exceeded-compilier-concurrency-limit'
        )
      })

      it('runs the smoke test past the limits', async ctx => {
        // a failed health check gets a busy VM replaced
        const lock = await ctx.LockManager.acquire('smoke_test', {
          isSmokeTest: true,
        })
        expect(await lock.queueToRun()).to.equal(true)
      })
    })
  })

  describe('at the overload limit', () => {
    it('is overloaded once it turns compiles away', async ctx => {
      for (let i = 1; i < ctx.Settings.compileOverloadLimit; i++) {
        await ctx.LockManager.acquire('other_' + i)
      }
      expect(ctx.LockManager.isOverloaded()).to.equal(false)
      await ctx.LockManager.acquire('last')
      expect(ctx.LockManager.isOverloaded()).to.equal(true)
    })
  })

  describe('when a stopped lock is not yet released', () => {
    it('counts it against the overload limit', async ctx => {
      const stopped = await ctx.LockManager.acquire('stopped')
      stopped.stopWaiting()
      for (let i = 1; i < ctx.Settings.compileOverloadLimit; i++) {
        await ctx.LockManager.acquire('other_' + i)
      }
      await expect(ctx.LockManager.acquire('another')).to.be.rejectedWith(
        Errors.TooManyCompileRequestsError
      )
    })
  })

  describe('load', () => {
    beforeEach(async ctx => {
      ctx.compiling = await ctx.LockManager.acquire('compiling', {
        loadFactor: 0.4,
      })
      await ctx.compiling.queueToRun()
      await ctx.LockManager.acquire('syncing', { loadFactor: 0.4 })
    })

    it('counts the running compiles by their load factor', ctx => {
      expect(ctx.LockManager.countCompiles().compiling).to.equal(0.4)
    })

    it('counts the compiles that sync or wait as pending', async ctx => {
      for (let i = 0; i < 4; i++) {
        const lock = await ctx.LockManager.acquire('running_' + i)
        await lock.queueToRun()
      }
      const waiting = await ctx.LockManager.acquire('waiting')
      waiting.queueToRun()
      expect(ctx.LockManager.countCompiles()).to.deep.equal({
        running: 5,
        pending: 2,
        compiling: 4.4,
      })
    })

    it('leaves out a stopped compile', async ctx => {
      const stopped = await ctx.LockManager.acquire('stopped')
      stopped.stopWaiting()
      expect(ctx.LockManager.countCompiles().pending).to.equal(1)
    })
  })

  describe('cleanup locks', () => {
    it('can be acquired for a free key', ctx => {
      const lock = ctx.LockManager.acquireForCleanup(ctx.key)
      expect(lock).to.exist
      lock.release()
    })

    it('cannot be acquired while compiling', async ctx => {
      const lock = await ctx.LockManager.acquire(ctx.key)
      expect(ctx.LockManager.acquireForCleanup(ctx.key)).to.equal(null)
      lock.release()
    })

    it('can be acquired once a compile lock expired', async ctx => {
      await ctx.LockManager.acquire(ctx.key)
      ctx.clock.tick(15 * 60 * 1000)
      const lock = ctx.LockManager.acquireForCleanup(ctx.key)
      expect(lock).to.exist
      lock.release()
    })

    it('cannot be acquired twice', ctx => {
      const lock = ctx.LockManager.acquireForCleanup(ctx.key)
      expect(ctx.LockManager.acquireForCleanup(ctx.key)).to.equal(null)
      lock.release()
    })

    it('make a compile wait for the cleanup', async ctx => {
      const cleanupLock = ctx.LockManager.acquireForCleanup(ctx.key)
      let acquired = false
      const pending = ctx.LockManager.acquire(ctx.key).then(lock => {
        acquired = true
        return lock
      })
      await Promise.resolve()
      expect(acquired).to.equal(false)
      cleanupLock.release()
      const lock = await pending
      expect(acquired).to.equal(true)
      lock.release()
    })

    it('let one of two waiting compiles take the lock', async ctx => {
      const cleanupLock = ctx.LockManager.acquireForCleanup(ctx.key)
      const first = ctx.LockManager.acquire(ctx.key)
      const second = ctx.LockManager.acquire(ctx.key)
      cleanupLock.release()
      await expect(second).to.be.rejectedWith(Errors.AlreadyCompilingError)
      const lock = await first
      lock.release()
    })

    it('do not count towards the concurrency limit', async ctx => {
      const locks = []
      for (let i = 0; i <= ctx.Settings.compileConcurrencyLimit; i++) {
        locks.push(ctx.LockManager.acquireForCleanup('cleanup_key' + i))
      }
      const lock = await ctx.LockManager.acquire(ctx.key)
      expect(lock).to.exist
      lock.release()
      for (const l of locks) l.release()
    })

    it('are not returned as existing compile locks', ctx => {
      const lock = ctx.LockManager.acquireForCleanup(ctx.key)
      expect(ctx.LockManager.getExistingLock(ctx.key)).to.equal(undefined)
      lock.release()
    })

    it('are not counted as compile locks', async ctx => {
      const cleanupLock = ctx.LockManager.acquireForCleanup('cleanup_key')
      const lock = await ctx.LockManager.acquire(ctx.key)
      expect(ctx.LockManager.countCompiles()).to.deep.include({
        running: 0,
        pending: 1,
      })
      lock.release()
      cleanupLock.release()
      expect(ctx.LockManager.countCompiles()).to.deep.include({
        running: 0,
        pending: 0,
      })
    })
  })
})
