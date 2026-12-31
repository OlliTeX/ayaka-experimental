import { vi, describe, beforeEach, afterEach, it, expect } from 'vitest'
import sinon from 'sinon'
import os from 'node:os'

describe('LoadAgent', () => {
  beforeEach(async ctx => {
    ctx.Settings = {
      compileOverloadLimit: 160,
      internal: {
        load_balancer_agent: { allow_maintenance: true, max_weight: 100 },
      },
    }
    ctx.Metrics = { inc: sinon.stub() }
    ctx.loadFactor = 1
    ctx.nLocks = 0
    ctx.nPending = 0
    ctx.overloaded = false
    ctx.diskCritical = false
    vi.resetModules()
    vi.doMock('@overleaf/settings', () => ({ default: ctx.Settings }))
    vi.doMock('@overleaf/metrics', () => ({ default: ctx.Metrics }))
    vi.doMock('../../../app/js/DiskCleanup.js', () => ({
      getLoadFactor: () => ctx.loadFactor,
      isAnyDiskCriticalLow: () => ctx.diskCritical,
    }))
    vi.doMock('../../../app/js/LockManager.js', () => ({
      default: {
        countCompiles: () => ({
          compiling: ctx.nLocks,
          pending: ctx.nPending,
        }),
        isOverloaded: () => ctx.overloaded,
      },
    }))
    ctx.LoadAgent = await import('../../../app/js/LoadAgent.js')
    ctx.weightAt = (load, cpus) => {
      vi.spyOn(os, 'loadavg').mockReturnValue([load, 0, 0])
      vi.spyOn(os, 'cpus').mockReturnValue(new Array(cpus).fill({}))
      return ctx.LoadAgent.computeWeight()
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('computeWeight', () => {
    describe('on a 16 vCPU VM', () => {
      // 15 CPUs for compiles, 24 run slots, 160 compiles at most
      it.for([
        [0, 0, 0, 100], // idle
        [0, 8, 2, 65], // just took 8 compiles, the load does not show them yet
        [0, 15, 4, 50],
        [0, 24, 8, 38], // all run slots taken
        [8, 8, 4, 47], // the load shows the compiles
        [8.5, 15, 4, 30], // compiles that use less than a CPU each
        [9.6, 9.6, 2, 36], // 12 compiles at a CPU quota of 0.8
        [15, 15, 8, 0], // all CPUs busy
        [10, 24, 40, 17], // many compiles, the load catching up
        [30, 24, 80, -60], // overloaded, compiles running
        [15, 0, 0, 100], // the load of compiles that are done lingers
        [30, 0, 0, 100],
        [30, 4, 2, 73],
        [5, 2, 1, 87], // other work besides the compiles
        [0, 0, 40, 75], // compiles that sync or wait fill a quarter of the room
        [0, 0, 160, 0], // and all of it
        [0, 15, 80, 50], // the tighter of the CPUs and the room, not 25
        [0, 15, 120, 25],
        [12, 13, 150, 6], // both short of full: no maint
      ])(
        'at load %s with %s compiles and %s pending: %s',
        ([load, nLocks, nPending, weight], ctx) => {
          ctx.nLocks = nLocks
          ctx.nPending = nPending
          expect(Math.round(ctx.weightAt(load, 16))).to.equal(weight)
        }
      )
    })

    it('should stay out of maint while the CPUs and the room both have space', ctx => {
      vi.spyOn(os, 'cpus').mockReturnValue(new Array(16).fill({}))
      ctx.nLocks = 13
      ctx.nPending = 150
      // 1/16 of the room left, CPUs not full
      expect(ctx.LoadAgent.getReply()).to.equal('up, ready, 6%')
    })

    it('should stay in rotation with all CPUs busy', ctx => {
      vi.spyOn(os, 'loadavg').mockReturnValue([15, 0, 0])
      vi.spyOn(os, 'cpus').mockReturnValue(new Array(16).fill({}))
      ctx.nLocks = 15
      expect(ctx.LoadAgent.getReply()).to.equal('up, ready, 1%')
    })

    it('should go into maint once clsi turns compiles away', ctx => {
      ctx.overloaded = true
      expect(ctx.LoadAgent.getReply()).to.equal('maint, 0%')
    })

    it('should go into maint once a disk is critically low', ctx => {
      ctx.diskCritical = true
      ctx.loadFactor = 0
      expect(ctx.LoadAgent.getReply()).to.equal('maint, 0%')
    })

    it('should count the single CPU of a staging VM as working', ctx => {
      ctx.nLocks = 1
      // as on a VM with two CPUs, one of them for compiles
      expect(ctx.weightAt(0.5, 1)).to.equal(ctx.weightAt(0.5, 2))
    })

    it('should scale the weight by the load factor', ctx => {
      ctx.nLocks = 1
      const weight = ctx.weightAt(0.5, 8)
      ctx.loadFactor = 0.5
      expect(ctx.weightAt(0.5, 8)).to.equal(weight / 2)
    })

    it('should scale the weight to the configured maximum', ctx => {
      ctx.nLocks = 1
      const weight = ctx.weightAt(0.5, 8)
      ctx.Settings.internal.load_balancer_agent.max_weight = 65
      expect(ctx.weightAt(0.5, 8)).to.be.closeTo(weight * 0.65, 1e-9)
    })
  })

  describe('renderReply', () => {
    it('should offer the weight rounded to an integer', ctx => {
      expect(ctx.LoadAgent.renderReply(100 / 3)).to.equal('up, ready, 33%')
    })

    it('should offer a weight of 1 at least while clsi takes compiles', ctx => {
      expect(ctx.LoadAgent.renderReply(0.4, false)).to.equal('up, ready, 1%')
      expect(ctx.LoadAgent.renderReply(-10, false)).to.equal('up, ready, 1%')
    })

    it('should go into maint once clsi turns compiles away', ctx => {
      expect(ctx.LoadAgent.renderReply(50, true)).to.equal('maint, 0%')
    })

    describe('without maintenance', () => {
      beforeEach(ctx => {
        ctx.Settings.internal.load_balancer_agent.allow_maintenance = false
      })

      it('should offer a weight of 1 instead of maint', ctx => {
        expect(ctx.LoadAgent.renderReply(0, true)).to.equal('up, ready, 1%')
        expect(ctx.Metrics.inc).to.have.been.calledWith('clsi-prevented-maint')
      })

      it('should offer a weight of 1 while clsi turns compiles away, whatever the weight', ctx => {
        expect(ctx.LoadAgent.renderReply(15, true)).to.equal('up, ready, 1%')
      })

      it('should not count a VM that takes compiles', ctx => {
        expect(ctx.LoadAgent.renderReply(0, false)).to.equal('up, ready, 1%')
        expect(ctx.Metrics.inc).not.to.have.been.called
      })
    })
  })
})
