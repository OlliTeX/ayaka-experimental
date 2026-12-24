import { vi, describe, beforeEach, afterEach, it, expect } from 'vitest'
import sinon from 'sinon'
import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'

const modulePath = Path.join(import.meta.dirname, '../../../app/js/DiskCleanup')

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const PROJECT_ID = 'a'.repeat(24)
const USER_ID = 'b'.repeat(24)
const PER_USER = `${PROJECT_ID}-${USER_ID}`
const OTHER_PROJECT_ID = 'c'.repeat(24)
const CONVERSION = '7e0a3d1c-1f63-4d0c-9a52-2f4b8c6e5d10'
const OTHER_CONVERSION = '0d9f2b6a-5c1e-4f38-8a27-6b3e9c4d1f05'
const MAX_AGE = { compileMaxAgeMs: 24 * HOUR, outputMaxAgeMs: 90 * MINUTE }
const CLEANUP_INTERVAL_MS = 7 * SECOND

describe('DiskCleanup', () => {
  beforeEach(async ctx => {
    ctx.root = await fs.promises.mkdtemp(Path.join(os.tmpdir(), 'clsi-clean-'))
    ctx.Settings = {
      compileConcurrencyLimit: 10,
      diskCleanup: {
        targetFreePercent: 10,
        criticalFreePercent: 3,
        intervalMs: CLEANUP_INTERVAL_MS,
        ...MAX_AGE,
      },
      path: {
        compilesDir: Path.join(ctx.root, 'compiles'),
        clsiCacheDir: Path.join(ctx.root, 'cache'),
        outputDir: Path.join(ctx.root, 'output'),
      },
    }
    for (const dir of Object.values(ctx.Settings.path)) {
      await fs.promises.mkdir(dir)
    }
    ctx.Metrics = {
      inc: sinon.stub(),
      gauge: sinon.stub(),
      histogram: sinon.stub(),
    }
    ctx.CompileManager = {
      promises: {
        clearProject: sinon.stub().callsFake(async (name, lastUse) => {
          await fs.promises.rm(ctx.compileDir(name), {
            recursive: true,
            force: true,
          })
          ctx.CompileState.clearUse(name, lastUse)
        }),
      },
    }
    ctx.OutputCacheManager = {
      promises: { expireOutputFiles: sinon.stub().resolves() },
    }
    ctx.UrlCache = { promises: { clearProject: sinon.stub().resolves() } }
    vi.resetModules()
    vi.doMock('@overleaf/settings', () => ({ default: ctx.Settings }))
    vi.doMock('@overleaf/metrics', () => ({ default: ctx.Metrics }))
    vi.doMock('../../../app/js/CompileManager', () => ({
      default: ctx.CompileManager,
    }))
    vi.doMock('../../../app/js/OutputCacheManager', () => ({
      default: ctx.OutputCacheManager,
    }))
    vi.doMock('../../../app/js/UrlCache', () => ({ default: ctx.UrlCache }))
    ctx.DiskCleanup = await import(modulePath)
    ctx.CompileState = await import('../../../app/js/CompileState.js')
    ctx.LockManager = (await import('../../../app/js/LockManager.js')).default

    ctx.compileDir = name => Path.join(ctx.Settings.path.compilesDir, name)
    ctx.addCompile = async (name, ageMs) => {
      await fs.promises.mkdir(ctx.compileDir(name))
      ctx.CompileState.recordUse(name, Date.now() - ageMs)
    }
    ctx.addBuild = (name, ageMs) => {
      const buildId = `${(Date.now() - ageMs).toString(16)}-0123456789abcdef`
      ctx.CompileState.addBuild(name, buildId)
      return buildId
    }
    ctx.addRestoredBuild = (name, ageMs) => {
      const buildId = `00000000-0000-0000-0000-000000000000-${(Date.now() - ageMs).toString(16)}-0123456789abcdef`
      ctx.CompileState.addRestoredBuild(name, buildId)
      return buildId
    }
    ctx.exists = path => fs.existsSync(path)
    // The cache dir at freePercent, the other dirs at 50%.
    ctx.collectAt = async freePercent => {
      vi.spyOn(fs.promises, 'statfs').mockImplementation(async path => ({
        blocks: 100,
        bavail: path === ctx.Settings.path.clsiCacheDir ? freePercent : 50,
      }))
      await ctx.DiskCleanup.collectDiskStats()
    }
    ctx.round = (freePercent = 50) => {
      vi.spyOn(fs.promises, 'statfs').mockResolvedValue({
        blocks: 100,
        bavail: freePercent,
        bsize: 4096,
      })
      return ctx.DiskCleanup.runRound()
    }
  })

  afterEach(async ctx => {
    await fs.promises.rm(ctx.root, { recursive: true, force: true })
  })

  it('should collect the free space of the fullest disk', async ctx => {
    vi.spyOn(fs.promises, 'statfs').mockImplementation(async path => ({
      blocks: 200,
      bavail: path === ctx.Settings.path.clsiCacheDir ? 10 : 100,
    }))
    const { freePercent } = await ctx.DiskCleanup.collectDiskStats()
    expect(freePercent).to.equal(5)
    expect(ctx.DiskCleanup.getLoadFactor()).to.be.closeTo(2 / 7, 1e-9)
    expect(ctx.DiskCleanup.isAnyDiskCriticalLow()).to.equal(false)
  })

  it('should flag a disk below the critical level', async ctx => {
    await ctx.collectAt(2)
    expect(ctx.DiskCleanup.isAnyDiskCriticalLow()).to.equal(true)
  })

  describe('the load factor', () => {
    const loadFactorAt = async (ctx, freePercent) => {
      await ctx.collectAt(freePercent)
      return ctx.DiskCleanup.getLoadFactor()
    }

    it('should offer the full load at the target', async ctx => {
      expect(await loadFactorAt(ctx, 10)).to.equal(1)
    })

    it('should scale down the load just below the target', async ctx => {
      expect(await loadFactorAt(ctx, 9.3)).to.be.closeTo(0.9, 1e-9)
    })

    it('should scale down the load between the thresholds', async ctx => {
      expect(await loadFactorAt(ctx, 6.5)).to.be.closeTo(0.5, 1e-9)
    })

    it('should offer no load at the critical level', async ctx => {
      expect(await loadFactorAt(ctx, 3)).to.equal(0)
      expect(await loadFactorAt(ctx, 1)).to.equal(0)
    })

    it('should scale down to a configured critical level', async ctx => {
      ctx.Settings.diskCleanup.criticalFreePercent = 2
      expect(await loadFactorAt(ctx, 6)).to.be.closeTo(0.5, 1e-9)
      expect(ctx.DiskCleanup.isAnyDiskCriticalLow()).to.equal(false)
      expect(await loadFactorAt(ctx, 2)).to.equal(0)
      expect(ctx.DiskCleanup.isAnyDiskCriticalLow()).to.equal(false)
      expect(await loadFactorAt(ctx, 1.9)).to.equal(0)
      expect(ctx.DiskCleanup.isAnyDiskCriticalLow()).to.equal(true)
    })

    it('should offer no load with the target at the critical level', async ctx => {
      ctx.Settings.diskCleanup.targetFreePercent = 3
      expect(await loadFactorAt(ctx, 2.9)).to.equal(0)
      expect(await loadFactorAt(ctx, 3)).to.equal(1)
    })
  })

  it('should track the lowest free space since the last scrape', async ctx => {
    const { compilesDir, clsiCacheDir } = ctx.Settings.path
    await ctx.collectAt(20)
    await ctx.collectAt(4)
    await ctx.collectAt(30)
    const take = () =>
      new Map(ctx.DiskCleanup.takeLowestFreePercentSinceScrape())
    let lowest = take()
    expect(lowest.get(clsiCacheDir)).to.equal(4)
    expect(lowest.get(compilesDir)).to.equal(50)
    expect(take().size).to.equal(0)
    await ctx.collectAt(30)
    lowest = take()
    expect(lowest.get(clsiCacheDir)).to.equal(30)
  })

  it('should track how long the disk stays below a level', async ctx => {
    const start = Date.now()
    const belowSeconds = level =>
      Object.fromEntries(ctx.DiskCleanup.getSecondsBelow())[level]
    const maxSeconds = () =>
      Object.fromEntries(ctx.DiskCleanup.getMaxSecondsBelow())
    const collectAt = async (seconds, freePercent) => {
      vi.setSystemTime(start + seconds * SECOND)
      await ctx.collectAt(freePercent)
    }
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await collectAt(0, 50)
      await collectAt(10, 5)
      await collectAt(30, 2)
      await collectAt(35, 2)
      expect(belowSeconds('target')).to.equal(25)
      expect(belowSeconds('critical')).to.equal(5)
      // Scraped after the last check.
      vi.setSystemTime(start + 38 * SECOND)
      expect(maxSeconds()).to.deep.equal({ target: 28, critical: 8 })
      // A stretch lasts until the check that finds the disk above the level.
      await collectAt(40, 5)
      expect(belowSeconds('target')).to.equal(30)
      expect(belowSeconds('critical')).to.equal(0)
      expect(maxSeconds()).to.deep.equal({ target: 30, critical: 10 })
      await collectAt(50, 50)
      expect(belowSeconds('target')).to.equal(0)
      expect(maxSeconds()).to.deep.equal({ target: 40, critical: 10 })
      await collectAt(60, 5)
      await collectAt(70, 5)
      expect(belowSeconds('target')).to.equal(10)
      expect(maxSeconds()).to.deep.equal({ target: 40, critical: 10 })
      vi.setSystemTime(start + 110 * SECOND)
      expect(belowSeconds('target')).to.equal(50)
      expect(maxSeconds()).to.deep.equal({ target: 50, critical: 10 })
    } finally {
      vi.useRealTimers()
    }
  })

  it('should report the disk stats on scrape', async ctx => {
    const { prom } = (await vi.importActual('@overleaf/metrics')).default
    const registry = new prom.Registry()
    ctx.Metrics.prom = {
      Gauge: class extends prom.Gauge {
        constructor(config) {
          super({ ...config, registers: [registry] })
        }
      },
    }
    ctx.DiskCleanup.initMetrics()
    vi.useFakeTimers({ toFake: ['Date'] })
    const start = Date.now()
    try {
      await ctx.collectAt(4)
      vi.setSystemTime(start + 5 * SECOND)
      const metrics = await registry.metrics()
      expect(metrics).to.include(
        `disk_available_lowest_since_scrape_percent{path="${ctx.Settings.path.clsiCacheDir}"} 4\n`
      )
      expect(metrics).to.include('disk_below_level_seconds{level="target"} 5\n')
      expect(metrics).to.include(
        'disk_below_level_max_seconds{level="target"} 5\n'
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('should skip a disk that fails to report its free space', async ctx => {
    vi.spyOn(fs.promises, 'statfs').mockImplementation(async path => {
      if (path === ctx.Settings.path.clsiCacheDir) throw new Error('gone')
      return { blocks: 200, bavail: 100 }
    })
    const { freePercent } = await ctx.DiskCleanup.collectDiskStats()
    expect(freePercent).to.equal(50)
    expect(ctx.DiskCleanup.getLoadFactor()).to.equal(1)
  })

  describe('with enough free disk', () => {
    it('should pause after each round', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      expect(await ctx.round()).to.equal(CLEANUP_INTERVAL_MS)
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(false)
    })

    it('should keep compiles within the maximum age', async ctx => {
      await ctx.addCompile(PROJECT_ID, 23 * HOUR)
      await ctx.round()
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(true)
      expect(ctx.CompileState.getLastUse(PROJECT_ID)).to.be.above(0)
    })

    it('should remove compiles past the maximum age', async ctx => {
      await ctx.addCompile(PER_USER, 25 * HOUR)
      await ctx.round()
      expect(ctx.exists(ctx.compileDir(PER_USER))).to.equal(false)
      expect(ctx.CompileState.getLastUse(PER_USER)).to.equal(0)
      expect(ctx.CompileManager.promises.clearProject).to.have.been.calledWith(
        PER_USER
      )
    })

    it('should remove the per-user cache dir and expire the output builds', async ctx => {
      const cacheDir = Path.join(ctx.Settings.path.clsiCacheDir, PER_USER)
      await fs.promises.mkdir(cacheDir)
      await ctx.addCompile(PER_USER, 25 * HOUR)
      const buildId = ctx.addBuild(PER_USER, 25 * HOUR)
      await ctx.round()
      expect(ctx.exists(cacheDir)).to.equal(false)
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledWith(
        Path.join(ctx.Settings.path.outputDir, PER_USER),
        [buildId]
      )
    })

    it('should expire output builds past their maximum age', async ctx => {
      const buildId = ctx.addBuild(PROJECT_ID, 91 * MINUTE)
      ctx.addBuild(PROJECT_ID, 89 * MINUTE)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        [buildId]
      )
    })

    it('should expire the builds of a compile in use past their maximum age', async ctx => {
      await ctx.addCompile(PROJECT_ID, 0)
      ctx.addBuild(PROJECT_ID, 3 * HOUR)
      ctx.addBuild(PROJECT_ID, 2 * HOUR)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        sinon.match.array
      )
    })

    it('should expire the output builds beyond the newest few', async ctx => {
      for (const ageMs of [4, 3, 2, 1]) ctx.addBuild(PROJECT_ID, ageMs * MINUTE)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledWith(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID)
      )
    })

    it('should keep recent output builds', async ctx => {
      ctx.addBuild(PROJECT_ID, 10 * MINUTE)
      await ctx.round()
      expect(ctx.OutputCacheManager.promises.expireOutputFiles).not.to.have.been
        .called
    })

    it('should expire the output of a conversion after five minutes', async ctx => {
      const buildId = ctx.addBuild(CONVERSION, 5 * MINUTE + SECOND)
      ctx.addBuild(OTHER_CONVERSION, 5 * MINUTE - 10 * SECOND)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWith(
        Path.join(ctx.Settings.path.outputDir, CONVERSION),
        [buildId]
      )
    })

    it('should expire the output of a submission after five minutes', async ctx => {
      const submission = `${PROJECT_ID}_v3`
      const buildId = ctx.addBuild(submission, 5 * MINUTE + SECOND)
      ctx.addBuild(`${OTHER_PROJECT_ID}_v3`, 5 * MINUTE - 10 * SECOND)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWith(
        Path.join(ctx.Settings.path.outputDir, submission),
        [buildId]
      )
    })
  })

  describe('restored builds', () => {
    it('should keep a restored build of any age with enough free disk', async ctx => {
      // clsi-cache keeps the output of a compile for 8 days.
      ctx.addRestoredBuild(PROJECT_ID, 8 * 24 * HOUR)
      await ctx.round()
      expect(ctx.OutputCacheManager.promises.expireOutputFiles).not.to.have.been
        .called
    })

    it('should keep only the last restored build with enough free disk', async ctx => {
      // A crawl after a restart, or a failed removal, can leave more than one.
      const earlier = ctx.addRestoredBuild(PROJECT_ID, 20 * MINUTE)
      ctx.addRestoredBuild(PROJECT_ID, 10 * MINUTE)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        [earlier]
      )
    })

    it('should expire the restored builds with the last saved build', async ctx => {
      const saved = ctx.addBuild(PROJECT_ID, 91 * MINUTE)
      const restored = ctx.addRestoredBuild(PROJECT_ID, 10 * MINUTE)
      await ctx.round()
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        [saved, restored]
      )
    })

    it('should keep the restored build while a saved build stays', async ctx => {
      ctx.addBuild(PROJECT_ID, 10 * MINUTE)
      ctx.addRestoredBuild(PROJECT_ID, 20 * MINUTE)
      await ctx.round()
      expect(ctx.OutputCacheManager.promises.expireOutputFiles).not.to.have.been
        .called
    })

    it('should expire all restored builds below the target', async ctx => {
      const buildId = ctx.addRestoredBuild(PROJECT_ID, SECOND)
      ctx.addBuild(PROJECT_ID, SECOND)
      await ctx.round(5)
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        [buildId]
      )
    })

    it('should not count a restored build as the oldest build', async ctx => {
      // As the oldest, it would keep the cutoff at 79 minutes.
      ctx.addRestoredBuild(PROJECT_ID, 80 * MINUTE)
      const buildId = ctx.addBuild(OTHER_PROJECT_ID, 30 * MINUTE)
      await ctx.round(5)
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledWithExactly(
        Path.join(ctx.Settings.path.outputDir, OTHER_PROJECT_ID),
        [buildId]
      )
    })
  })

  describe('below the target', () => {
    it('should remove compiles older than the oldest plus the window', async ctx => {
      await ctx.addCompile(PROJECT_ID, 3 * HOUR)
      await ctx.addCompile(OTHER_PROJECT_ID, 3 * HOUR - 30 * 1000)
      await ctx.addCompile(PER_USER, 2 * HOUR)
      await ctx.round(5)
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(false)
      expect(ctx.exists(ctx.compileDir(OTHER_PROJECT_ID))).to.equal(false)
      expect(ctx.exists(ctx.compileDir(PER_USER))).to.equal(true)
    })

    it('should double the window while the disk stays low', async ctx => {
      await ctx.round(5)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(2 * MINUTE)
      await ctx.round(5)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(4 * MINUTE)
    })

    it('should halve the window once the disk recovered', async ctx => {
      await ctx.round(5)
      await ctx.round(5)
      await ctx.round(50)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(2 * MINUTE)
    })

    it('should widen the window to the time between rounds', async ctx => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        await ctx.addCompile(PROJECT_ID, 3 * HOUR)
        ctx.CompileManager.promises.clearProject.callsFake(async () => {
          vi.setSystemTime(Date.now() + 10 * MINUTE)
        })
        await ctx.round(5)
      } finally {
        vi.useRealTimers()
      }
      // The next round follows right away.
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(10 * MINUTE + 1)
    })

    it('should widen the window to the time until a round after a pause', async ctx => {
      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        await ctx.addCompile(PROJECT_ID, 3 * HOUR)
        ctx.CompileManager.promises.clearProject.callsFake(async () => {
          vi.setSystemTime(Date.now() + 10 * MINUTE)
          throw new Error('disk on fire')
        })
        await ctx.round(5)
      } finally {
        vi.useRealTimers()
      }
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(
        10 * MINUTE + CLEANUP_INTERVAL_MS
      )
    })

    it('should go on right away while the rounds expire anything', async ctx => {
      await ctx.addCompile(PROJECT_ID, 3 * HOUR)
      expect(await ctx.round(5)).to.equal(1)
      expect(await ctx.round(5)).to.equal(CLEANUP_INTERVAL_MS)
    })

    it('should pause after a round that found a compile running', async ctx => {
      await ctx.addCompile(PROJECT_ID, 3 * HOUR)
      const lock = await ctx.LockManager.acquire(ctx.compileDir(PROJECT_ID))
      try {
        expect(await ctx.round(5)).to.equal(CLEANUP_INTERVAL_MS)
      } finally {
        lock.release()
      }
    })

    it('should keep the window within its bounds', async ctx => {
      await ctx.round(50)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(MINUTE)
      for (let i = 0; i < 10; i++) await ctx.round(5)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(HOUR)
    })

    it('should keep compiles younger than twice the longest compile', async ctx => {
      await ctx.addCompile(PROJECT_ID, 20 * MINUTE)
      for (let i = 0; i < 10; i++) await ctx.round(5)
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(true)
    })

    it('should keep output builds of a retried compile', async ctx => {
      // A compile takes up to 12 minutes end-to-end. Its build id dates from
      // before its start, and from before the first attempt of a retry.
      ctx.addBuild(PROJECT_ID, 23 * MINUTE)
      for (let i = 0; i < 10; i++) await ctx.round(5)
      expect(ctx.OutputCacheManager.promises.expireOutputFiles).not.to.have.been
        .called
    })

    it('should expire the builds of a compile in use oldest first', async ctx => {
      await ctx.addCompile(PROJECT_ID, 0)
      ctx.addBuild(PROJECT_ID, HOUR)
      ctx.addBuild(OTHER_PROJECT_ID, 50 * MINUTE)
      await ctx.round(5)
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledOnceWithExactly(
        Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
        sinon.match.array
      )
    })

    it('should move on from an item that cannot be removed', async ctx => {
      await ctx.addCompile(PROJECT_ID, 10 * HOUR)
      await ctx.addCompile(OTHER_PROJECT_ID, 5 * HOUR)
      ctx.CompileManager.promises.clearProject
        .withArgs(PROJECT_ID)
        .rejects(new Error('disk on fire'))
      for (let i = 0; i < 3; i++) await ctx.round(5)
      expect(ctx.exists(ctx.compileDir(OTHER_PROJECT_ID))).to.equal(false)
    })

    it('should expire output builds while older compiles remain', async ctx => {
      await ctx.addCompile(PROJECT_ID, 3 * HOUR)
      await ctx.addCompile(PER_USER, 2 * HOUR)
      ctx.addBuild(OTHER_PROJECT_ID, HOUR)
      await ctx.round(5)
      expect(
        ctx.OutputCacheManager.promises.expireOutputFiles
      ).to.have.been.calledWith(
        Path.join(ctx.Settings.path.outputDir, OTHER_PROJECT_ID)
      )
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(false)
      expect(ctx.exists(ctx.compileDir(PER_USER))).to.equal(true)
    })
  })

  describe('with settings', () => {
    it('should aim for the configured free space', async ctx => {
      ctx.Settings.diskCleanup.targetFreePercent = 5
      await ctx.round(7)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(MINUTE)
      await ctx.round(4)
      expect(ctx.DiskCleanup.getWindowMs()).to.equal(2 * MINUTE)
    })
  })

  describe('while compiling', () => {
    it('should keep a compile that holds the lock', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      const lock = await ctx.LockManager.acquire(ctx.compileDir(PROJECT_ID))
      await ctx.round()
      lock.release()
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(true)
    })

    it('should keep a compile used during the round', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      await ctx.addCompile(OTHER_PROJECT_ID, 25 * HOUR)
      ctx.UrlCache.promises.clearProject.onFirstCall().callsFake(async () => {
        ctx.CompileState.recordUse(OTHER_PROJECT_ID)
      })
      await ctx.round()
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(false)
      expect(ctx.exists(ctx.compileDir(OTHER_PROJECT_ID))).to.equal(true)
    })

    it('should keep a use recorded during the removal', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      const lastUse = ctx.CompileState.getLastUse(PROJECT_ID)
      ctx.UrlCache.promises.clearProject.callsFake(async () => {
        // A compile arrives, and waits for the lock.
        ctx.CompileState.recordUse(PROJECT_ID)
      })
      await ctx.round()
      expect(ctx.CompileManager.promises.clearProject).to.have.been.calledWith(
        PROJECT_ID,
        lastUse
      )
      expect(ctx.CompileState.getLastUse(PROJECT_ID)).to.be.above(lastUse)
      expect(ctx.CompileState.isLastCompileOfProject(PROJECT_ID)).to.equal(true)
    })

    it('should keep the compile when the project cache clear fails', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      ctx.UrlCache.promises.clearProject.rejects(new Error('disk on fire'))
      await ctx.round()
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(true)
      expect(ctx.CompileState.getLastUse(PROJECT_ID)).to.be.above(0)
    })

    it('should let a compile take the lock afterwards', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      await ctx.round()
      const lock = await ctx.LockManager.acquire(ctx.compileDir(PROJECT_ID))
      expect(lock).to.exist
      lock.release()
    })
  })

  describe('project caches', () => {
    it('should keep the project cache while a compile of the project stays', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      await ctx.addCompile(PER_USER, HOUR)
      await ctx.round()
      expect(ctx.UrlCache.promises.clearProject).not.to.have.been.called
    })

    it('should remove the cache of a submission by its full name', async ctx => {
      const submission = `${PROJECT_ID}_v3`
      await ctx.addCompile(submission, 25 * HOUR)
      await ctx.addCompile(PROJECT_ID, HOUR)
      await ctx.round()
      expect(ctx.UrlCache.promises.clearProject).to.have.been.calledOnceWith(
        submission
      )
    })

    it('should remove the cache of a conversion by its full name', async ctx => {
      const conversion = '0b8d3e7c-5f1a-4c2e-9d6b-7a1f2e3c4d5e'
      await ctx.addCompile(conversion, 25 * HOUR)
      await ctx.round()
      expect(ctx.UrlCache.promises.clearProject).to.have.been.calledOnceWith(
        conversion
      )
    })

    it('should retry a project cache that failed to go', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      ctx.UrlCache.promises.clearProject
        .onFirstCall()
        .rejects(new Error('disk on fire'))
      await ctx.round()
      await ctx.round()
      expect(ctx.UrlCache.promises.clearProject).to.have.been.calledTwice
    })

    it('should remove the project cache with the last compile', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      await ctx.addCompile(PER_USER, 26 * HOUR)
      await ctx.round()
      expect(ctx.UrlCache.promises.clearProject).to.have.been.calledOnceWith(
        PROJECT_ID
      )
    })
  })

  describe('a cache clear', () => {
    it('should remove the compile and the project cache, also while other compiles stay', async ctx => {
      await ctx.addCompile(PER_USER, HOUR)
      await ctx.addCompile(PROJECT_ID, HOUR)
      const cacheDir = Path.join(ctx.Settings.path.clsiCacheDir, PER_USER)
      await fs.promises.mkdir(cacheDir)
      expect(await ctx.DiskCleanup.removeCompile(PER_USER, 'cleared')).to.equal(
        true
      )
      expect(ctx.exists(ctx.compileDir(PER_USER))).to.equal(false)
      expect(ctx.exists(cacheDir)).to.equal(false)
      expect(ctx.CompileState.getLastUse(PER_USER)).to.equal(0)
      expect(ctx.UrlCache.promises.clearProject).to.have.been.calledOnceWith(
        PROJECT_ID,
        { reason: 'cleared' }
      )
      expect(ctx.Metrics.inc).not.to.have.been.calledWith('disk_cleanup')
    })

    it('should skip a compile that holds the lock', async ctx => {
      await ctx.addCompile(PROJECT_ID, HOUR)
      const lock = await ctx.LockManager.acquire(ctx.compileDir(PROJECT_ID))
      const removed = await ctx.DiskCleanup.removeCompile(PROJECT_ID, 'cleared')
      lock.release()
      expect(removed).to.equal(false)
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(true)
    })

    it('should wait for a pending cleanup of the compile', async ctx => {
      await ctx.addCompile(PROJECT_ID, HOUR)
      const lock = ctx.LockManager.acquireForCleanup(ctx.compileDir(PROJECT_ID))
      const removal = ctx.DiskCleanup.removeCompile(PROJECT_ID, 'cleared')
      lock.release()
      expect(await removal).to.equal(true)
      expect(ctx.exists(ctx.compileDir(PROJECT_ID))).to.equal(false)
    })

    it('should let two cache clears wait for a pending cleanup in turn', async ctx => {
      await ctx.addCompile(PROJECT_ID, HOUR)
      const lock = ctx.LockManager.acquireForCleanup(ctx.compileDir(PROJECT_ID))
      const first = ctx.DiskCleanup.removeCompile(PROJECT_ID, 'cleared')
      const second = ctx.DiskCleanup.removeCompile(PROJECT_ID, 'cleared')
      lock.release()
      expect(await Promise.all([first, second])).to.deep.equal([true, true])
    })
  })

  describe('metrics', () => {
    it('should report the maximum age of the compiles', async ctx => {
      await ctx.round()
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'project_persistence_expiry_timeout',
        MAX_AGE.compileMaxAgeMs
      )
    })

    it('should report the lowered maximum age of the compiles', async ctx => {
      await ctx.addCompile(PROJECT_ID, 3 * HOUR)
      await ctx.round(5)
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'project_persistence_expiry_timeout',
        sinon.match.number.and(
          sinon.match(ms => ms >= 3 * HOUR - MINUTE && ms < 3 * HOUR)
        )
      )
    })

    it('should report the maximum age of each kind in seconds', async ctx => {
      await ctx.round()
      for (const [kind, ms] of [
        ['compiles', MAX_AGE.compileMaxAgeMs],
        ['builds', MAX_AGE.outputMaxAgeMs],
      ]) {
        expect(ctx.Metrics.gauge).to.have.been.calledWith(
          'disk_cleanup_max_age_seconds',
          ms / SECOND,
          1,
          { kind }
        )
      }
    })

    it('should report the lowered maximum age of the output builds', async ctx => {
      ctx.addBuild(PROJECT_ID, HOUR)
      await ctx.round(5)
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'disk_cleanup_max_age_seconds',
        sinon.match(s => s >= 3600 - 60 && s < 3600),
        1,
        { kind: 'builds' }
      )
    })

    it('should report the window in seconds', async ctx => {
      await ctx.round()
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'disk_cleanup_window_seconds',
        MINUTE / SECOND
      )
    })

    it('should report the age of the oldest items in seconds', async ctx => {
      await ctx.addCompile(PROJECT_ID, HOUR)
      ctx.addBuild(PROJECT_ID, 10 * MINUTE)
      await ctx.round()
      const ageOf = kind =>
        ctx.Metrics.gauge
          .getCalls()
          .find(
            ({ args }) =>
              args[0] === 'disk_cleanup_oldest_age_seconds' &&
              args[3].kind === kind
          ).args[1]
      expect(ageOf('compiles')).to.be.within(3600, 3601)
      expect(ageOf('builds')).to.be.within(600, 601)
    })

    it('should report the lowest free space ever', async ctx => {
      const { clsiCacheDir } = ctx.Settings.path
      const statfs = vi.spyOn(fs.promises, 'statfs')
      for (const bavail of [100, 20, 60]) {
        statfs.mockImplementation(async path => ({
          blocks: 200,
          bavail: path === clsiCacheDir ? bavail : 150,
        }))
        await ctx.DiskCleanup.collectDiskStats()
      }
      const lowest = ctx.Metrics.gauge
        .getCalls()
        .filter(({ args }) => args[0] === 'disk_available_lowest_percent')
        .slice(-3)
        .map(({ args }) => [args[3].path, args[1]])
      expect(lowest).to.deep.equal([
        [ctx.Settings.path.compilesDir, 75],
        [ctx.Settings.path.outputDir, 75],
        [clsiCacheDir, 10],
      ])
    })

    it('should report the free space a round gained on the fullest disk', async ctx => {
      const { clsiCacheDir } = ctx.Settings.path
      let bavail = 40
      vi.spyOn(fs.promises, 'statfs').mockImplementation(async path => ({
        blocks: 200,
        bavail: path === clsiCacheDir ? bavail : 150,
        bsize: 4096,
      }))
      ctx.OutputCacheManager.promises.expireOutputFiles.callsFake(async () => {
        bavail = 70
      })
      ctx.addBuild(PROJECT_ID, 91 * MINUTE)
      await ctx.DiskCleanup.runRound()
      expect(ctx.Metrics.gauge).to.have.been.calledWithExactly(
        'disk_cleanup_round_freed_bytes',
        30 * 4096
      )
    })

    it('should report the duration of reading the compile state', async ctx => {
      await ctx.round()
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'disk_cleanup_state_read_duration_seconds',
        sinon.match.number
      )
    })

    it('should report the duration of a round', async ctx => {
      await ctx.round()
      expect(ctx.Metrics.gauge).to.have.been.calledWith(
        'disk_cleanup_round_duration_seconds',
        sinon.match.number
      )
    })

    it('should count failed removals', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      ctx.CompileManager.promises.clearProject.rejects(
        new Error('disk on fire')
      )
      await ctx.round()
      expect(ctx.Metrics.inc).to.have.been.calledWith('disk_cleanup', 1, {
        path: 'failed',
      })
    })

    it('should count removed compiles', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      await ctx.round()
      expect(ctx.Metrics.inc).to.have.been.calledWith('disk_cleanup', 1, {
        path: 'compile',
      })
    })

    it('should count removals skipped for a compile that holds the lock', async ctx => {
      await ctx.addCompile(PROJECT_ID, 25 * HOUR)
      const lock = await ctx.LockManager.acquire(ctx.compileDir(PROJECT_ID))
      await ctx.round()
      lock.release()
      expect(ctx.Metrics.inc).to.have.been.calledWith('disk_cleanup', 1, {
        path: 'locked',
      })
    })

    it('should count output expiries', async ctx => {
      ctx.addBuild(PROJECT_ID, 91 * MINUTE)
      await ctx.round()
      expect(ctx.Metrics.inc).to.have.been.calledWith('disk_cleanup', 1, {
        path: 'output',
      })
    })

    it('should report no oldest item as age 0', async ctx => {
      ctx.addRestoredBuild(PROJECT_ID, 10 * MINUTE)
      await ctx.round()
      for (const kind of ['compiles', 'builds']) {
        expect(ctx.Metrics.gauge).to.have.been.calledWith(
          'disk_cleanup_oldest_age_seconds',
          0,
          1,
          { kind }
        )
      }
    })

    it('should report the size of the compile state', async ctx => {
      await ctx.addCompile(PROJECT_ID, HOUR)
      ctx.addBuild(PROJECT_ID, 10 * MINUTE)
      ctx.addBuild(PROJECT_ID, 20 * MINUTE)
      ctx.addBuild(OTHER_PROJECT_ID, 10 * MINUTE)
      ctx.addRestoredBuild(PER_USER, 10 * MINUTE)
      await ctx.round()
      for (const [kind, n] of [
        ['compiles', 1],
        ['outputs', 3],
        ['builds', 3],
        ['restored-builds', 1],
      ]) {
        expect(ctx.Metrics.gauge).to.have.been.calledWith(
          'disk_cleanup_state_count',
          n,
          1,
          { kind }
        )
      }
    })
  })

  it('should carry on after a failed removal', async ctx => {
    await ctx.addCompile(PROJECT_ID, 25 * HOUR)
    await ctx.addCompile(OTHER_PROJECT_ID, 25 * HOUR)
    ctx.CompileManager.promises.clearProject
      .onFirstCall()
      .rejects(new Error('disk on fire'))
    await ctx.round()
    expect(ctx.exists(ctx.compileDir(OTHER_PROJECT_ID))).to.equal(false)
  })

  it('should expire the output builds of a compile that failed to go', async ctx => {
    await ctx.addCompile(PROJECT_ID, 25 * HOUR)
    const buildId = ctx.addBuild(PROJECT_ID, 91 * MINUTE)
    ctx.CompileManager.promises.clearProject.rejects(new Error('disk on fire'))
    await ctx.round()
    expect(
      ctx.OutputCacheManager.promises.expireOutputFiles
    ).to.have.been.calledWith(
      Path.join(ctx.Settings.path.outputDir, PROJECT_ID),
      [buildId]
    )
  })
})
