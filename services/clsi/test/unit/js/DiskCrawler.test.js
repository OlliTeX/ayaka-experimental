import { vi, describe, beforeEach, afterEach, it, expect } from 'vitest'
import sinon from 'sinon'
import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'

const modulePath = Path.join(import.meta.dirname, '../../../app/js/DiskCrawler')

const NAME = 'a'.repeat(24) + '-' + 'b'.repeat(24)
const OTHER_NAME = 'c'.repeat(24)
const MINUTE = 60 * 1000

describe('DiskCrawler', () => {
  beforeEach(async ctx => {
    ctx.root = await fs.promises.mkdtemp(Path.join(os.tmpdir(), 'clsi-crawl-'))
    ctx.Settings = {
      path: {
        compilesDir: Path.join(ctx.root, 'compiles'),
        clsiCacheDir: Path.join(ctx.root, 'cache'),
        outputDir: Path.join(ctx.root, 'output'),
      },
      diskCleanup: { startUpCrawlerIOPS: 200 },
      enablePdfCaching: false,
    }
    for (const dir of Object.values(ctx.Settings.path)) {
      await fs.promises.mkdir(dir)
    }
    vi.doMock('@overleaf/settings', () => ({ default: ctx.Settings }))
    vi.doMock('@overleaf/logger', () => ({
      default: (ctx.logger = {
        debug: sinon.stub(),
        info: sinon.stub(),
        warn: sinon.stub(),
        err: sinon.stub(),
        error: sinon.stub(),
      }),
    }))
    ctx.DiskCrawler = await import(modulePath)
    ctx.CompileState = await import('../../../app/js/CompileState.js')
    ctx.getBuilds = name =>
      new Map(ctx.CompileState.entries()).get(name)?.builds ?? []
    ctx.outputDir = name => Path.join(ctx.Settings.path.outputDir, name)
    ctx.writeBuild = async (name, ageMs) => {
      const buildId = `${(Date.now() - ageMs).toString(16)}-0123456789abcdef`
      await fs.promises.mkdir(
        Path.join(ctx.outputDir(name), 'generated-files', buildId),
        { recursive: true }
      )
      return buildId
    }
    ctx.makeOlderThanStart = async path => {
      const t = new Date(performance.timeOrigin - MINUTE)
      await fs.promises.utimes(path, t, t)
    }
    ctx.crawl = () => ctx.DiskCrawler.crawlDisk()
  })

  afterEach(async ctx => {
    await fs.promises.rm(ctx.root, { recursive: true, force: true })
  })

  it('should record the output builds on disk', async ctx => {
    const builds = [
      await ctx.writeBuild(NAME, 100 * MINUTE),
      await ctx.writeBuild(NAME, 10 * MINUTE),
    ]
    const otherBuild = await ctx.writeBuild(OTHER_NAME, 30 * MINUTE)
    await ctx.crawl()
    expect(ctx.getBuilds(NAME)).to.have.members(builds)
    expect(ctx.getBuilds(OTHER_NAME)).to.deep.equal([otherBuild])
  })

  it('should record the restored builds in a tier of their own', async ctx => {
    const buildId = `${(Date.now() - 10 * MINUTE).toString(16)}-0123456789abcdef`
    const restoredBuildId = `00000000-0000-0000-0000-000000000000-${buildId}`
    const dir = Path.join(
      ctx.outputDir(NAME),
      'generated-files',
      restoredBuildId
    )
    await fs.promises.mkdir(dir, { recursive: true })
    await ctx.makeOlderThanStart(dir)
    await ctx.crawl()
    const entry = new Map(ctx.CompileState.entries()).get(NAME)
    expect(entry?.restoredBuilds).to.deep.equal([restoredBuildId])
    expect(entry?.builds).to.deep.equal([])
    expect(fs.existsSync(dir)).to.equal(true)
  })

  it('should keep the builds recorded meanwhile', async ctx => {
    const onDisk = await ctx.writeBuild(NAME, 10 * MINUTE)
    // A save records its build before writing it.
    const recorded = `${Date.now().toString(16)}-0123456789abcdef`
    ctx.CompileState.addBuild(NAME, recorded)
    await ctx.crawl()
    expect(ctx.getBuilds(NAME)).to.have.members([onDisk, recorded])
  })

  it('should remove an output dir without builds', async ctx => {
    await fs.promises.mkdir(Path.join(ctx.outputDir(NAME), 'content', 'x'), {
      recursive: true,
    })
    await fs.promises.mkdir(
      Path.join(ctx.outputDir(OTHER_NAME), 'generated-files'),
      { recursive: true }
    )
    await ctx.crawl()
    expect(fs.existsSync(ctx.outputDir(NAME))).to.equal(false)
    expect(fs.existsSync(ctx.outputDir(OTHER_NAME))).to.equal(false)
    expect([...ctx.CompileState.entries()]).to.deep.equal([])
  })

  it('should keep a build saved while it crawls', async ctx => {
    const buildsDir = Path.join(ctx.outputDir(NAME), 'generated-files')
    await fs.promises.mkdir(buildsDir, { recursive: true })
    const OutputCacheManager = (
      await import('../../../app/js/OutputCacheManager.js')
    ).default
    const buildId = `${Date.now().toString(16)}-0123456789abcdef`
    let save
    const realOpendir = fs.promises.opendir
    vi.spyOn(fs.promises, 'opendir').mockImplementation(
      async (path, ...args) => {
        const dir = await realOpendir(path, ...args)
        if (path === buildsDir && !save) {
          // A save queues behind the crawl of the dir, and creates the dirs.
          save = OutputCacheManager.promises.queueDirOperation(
            ctx.outputDir(NAME),
            async () => {
              await fs.promises.mkdir(Path.join(buildsDir, buildId), {
                recursive: true,
              })
              ctx.CompileState.addBuild(NAME, buildId)
            }
          )
        }
        return dir
      }
    )
    try {
      await ctx.crawl()
      await save
    } finally {
      vi.restoreAllMocks()
    }
    expect(fs.existsSync(Path.join(buildsDir, buildId))).to.equal(true)
    expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
  })

  it('should remove the strays of an output dir in turn with its other operations', async ctx => {
    const buildsDir = Path.join(ctx.outputDir(NAME), 'generated-files')
    const stray = Path.join(buildsDir, 'x~')
    await fs.promises.mkdir(stray, { recursive: true })
    await ctx.makeOlderThanStart(stray)
    const OutputCacheManager = (
      await import('../../../app/js/OutputCacheManager.js')
    ).default
    let next
    const realOpendir = fs.promises.opendir
    vi.spyOn(fs.promises, 'opendir').mockImplementation(
      async (path, ...args) => {
        const dir = await realOpendir(path, ...args)
        if (path === buildsDir && !next) {
          // The next operation on the dir queues behind the crawl.
          next = OutputCacheManager.promises.queueDirOperation(
            ctx.outputDir(NAME),
            async () => fs.existsSync(stray)
          )
        }
        return dir
      }
    )
    try {
      await ctx.crawl()
      expect(await next).to.equal(false)
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('should remove stray entries from before the start', async ctx => {
    const buildId = await ctx.writeBuild(NAME, 10 * MINUTE)
    const strayBuild = Path.join(ctx.outputDir(NAME), 'generated-files', 'x~')
    await fs.promises.mkdir(strayBuild)
    await ctx.makeOlderThanStart(strayBuild)
    // Build ids start with an 11-char hex date, see BUILD_REGEX.
    const shortDate = Path.join(
      ctx.outputDir(NAME),
      'generated-files',
      'ff-0123456789abcdef'
    )
    await fs.promises.mkdir(shortDate)
    await ctx.makeOlderThanStart(shortDate)
    const strayFile = ctx.outputDir('stray.log')
    await fs.promises.writeFile(strayFile, '')
    await ctx.makeOlderThanStart(strayFile)
    await ctx.crawl()
    expect(fs.existsSync(strayBuild)).to.equal(false)
    expect(fs.existsSync(strayFile)).to.equal(false)
    expect(fs.existsSync(shortDate)).to.equal(false)
    expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    expect(ctx.getBuilds('stray.log')).to.deep.equal([])
  })

  it('should keep stray entries from after the start', async ctx => {
    const buildId = await ctx.writeBuild(NAME, 10 * MINUTE)
    const strayBuild = Path.join(ctx.outputDir(NAME), 'generated-files', 'x~')
    await fs.promises.mkdir(strayBuild)
    const strayFile = ctx.outputDir('stray.log')
    await fs.promises.writeFile(strayFile, '')
    await ctx.crawl()
    expect(fs.existsSync(strayBuild)).to.equal(true)
    expect(fs.existsSync(strayFile)).to.equal(true)
    expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
  })

  it('should move on from an output dir it cannot crawl', async ctx => {
    await ctx.writeBuild(NAME, 10 * MINUTE)
    const otherBuild = await ctx.writeBuild(OTHER_NAME, 10 * MINUTE)
    const realOpendir = fs.promises.opendir
    vi.spyOn(fs.promises, 'opendir').mockImplementation((path, ...args) => {
      if (path.includes(NAME)) throw new Error('disk on fire')
      return realOpendir(path, ...args)
    })
    try {
      await ctx.crawl()
    } finally {
      vi.restoreAllMocks()
    }
    expect(ctx.getBuilds(NAME)).to.deep.equal([])
    expect(ctx.getBuilds(OTHER_NAME)).to.deep.equal([otherBuild])
  })

  describe('compile dirs and cache dirs', () => {
    const SUBMISSION = '7e0a3d1c-1f63-4d0c-9a52-2f4b8c6e5d10'

    beforeEach(ctx => {
      ctx.mtime = new Date(Date.now() - MINUTE)
      ctx.addDir = async (parent, name) => {
        const path = Path.join(parent, name)
        await fs.promises.mkdir(path)
        await fs.promises.utimes(path, ctx.mtime, ctx.mtime)
        return path
      }
    })

    it('should record the compiles by the mtime of their dirs', async ctx => {
      await ctx.addDir(ctx.Settings.path.compilesDir, OTHER_NAME)
      await ctx.addDir(ctx.Settings.path.compilesDir, SUBMISSION)
      await ctx.addDir(ctx.Settings.path.clsiCacheDir, NAME)
      await ctx.crawl()
      for (const name of [OTHER_NAME, SUBMISSION, NAME]) {
        expect(ctx.CompileState.getLastUse(name)).to.equal(ctx.mtime.getTime())
      }
    })

    it('should record a dir with an mtime of 0', async ctx => {
      ctx.mtime = new Date(0)
      await ctx.addDir(ctx.Settings.path.compilesDir, NAME)
      await ctx.crawl()
      // A use of 0 means none, which the disk cleanup never removes.
      expect(ctx.CompileState.getLastUse(NAME)).to.be.above(0)
    })

    it('should record dot entries too', async ctx => {
      await ctx.addDir(ctx.Settings.path.compilesDir, '.dot')
      await ctx.crawl()
      expect(ctx.CompileState.getLastUse('.dot')).to.equal(ctx.mtime.getTime())
    })

    it('should log a dir it cannot read, unless it is gone', async ctx => {
      const broken = await ctx.addDir(ctx.Settings.path.compilesDir, NAME)
      const gone = await ctx.addDir(ctx.Settings.path.compilesDir, OTHER_NAME)
      const err = Object.assign(new Error('disk on fire'), { code: 'EIO' })
      const realStat = fs.promises.stat
      vi.spyOn(fs.promises, 'stat').mockImplementation(
        async (path, ...args) => {
          if (path === broken) throw err
          if (path === gone)
            throw Object.assign(new Error(), { code: 'ENOENT' })
          return await realStat(path, ...args)
        }
      )
      try {
        await ctx.crawl()
      } finally {
        vi.restoreAllMocks()
      }
      expect(ctx.logger.warn).to.have.been.calledOnceWith(
        sinon.match({ err, dir: ctx.Settings.path.compilesDir, name: NAME })
      )
      expect(ctx.CompileState.getLastUse(NAME)).to.equal(0)
      expect(ctx.CompileState.getLastUse(OTHER_NAME)).to.equal(0)
    })

    it('should slow down to the configured IOPS', async ctx => {
      ctx.Settings.diskCleanup.startUpCrawlerIOPS = 50
      for (let i = 0; i < 25; i++) {
        await ctx.addDir(ctx.Settings.path.compilesDir, `${i}`)
      }
      const t0 = performance.now()
      await ctx.crawl()
      // The 21st operation waits until the batch took 20ms per operation.
      expect(performance.now() - t0).to.be.at.least(300)
      expect(ctx.CompileState.getLastUse('24')).to.equal(ctx.mtime.getTime())
    })

    it('should move on from a dir it cannot list', async ctx => {
      await fs.promises.rm(ctx.Settings.path.compilesDir, { recursive: true })
      await ctx.addDir(ctx.Settings.path.clsiCacheDir, NAME)
      const buildId = await ctx.writeBuild(OTHER_NAME, 10 * MINUTE)
      await ctx.crawl()
      expect(ctx.logger.warn).to.have.been.calledWith(
        sinon.match({ dir: ctx.Settings.path.compilesDir })
      )
      expect(ctx.CompileState.getLastUse(NAME)).to.equal(ctx.mtime.getTime())
      expect(ctx.getBuilds(OTHER_NAME)).to.deep.equal([buildId])
    })
  })
})
