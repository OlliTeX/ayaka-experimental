import { vi, describe, beforeEach, afterEach, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'

const modulePath = Path.join(
  import.meta.dirname,
  '../../../app/js/OutputCacheManager'
)

const NAME = 'a'.repeat(24) + '-' + 'b'.repeat(24)
const MINUTE = 60 * 1000
const EDITOR_ID = '00000000-0000-0000-0000-000000000000'
const OTHER_EDITOR_ID = '11111111-1111-1111-1111-111111111111'

describe('OutputCacheManager', () => {
  beforeEach(async ctx => {
    ctx.root = await fs.promises.mkdtemp(Path.join(os.tmpdir(), 'clsi-out-'))
    vi.resetModules()
    vi.doMock('@overleaf/settings', () => ({
      default: {
        path: { outputDir: ctx.root },
        diskCleanup: {
          targetFreePercent: 10,
          compileMaxAgeMs: 24 * 60 * MINUTE,
          outputMaxAgeMs: 90 * MINUTE,
        },
        enablePdfCaching: false,
      },
    }))
    ctx.OutputCacheManager = (await import(modulePath)).default
    ctx.CompileState = await import('../../../app/js/CompileState.js')
    ctx.getBuilds = name =>
      new Map(ctx.CompileState.entries()).get(name)?.builds ?? []
    ctx.outputDir = Path.join(ctx.root, NAME)
    ctx.writeBuild = async (ageMs, editorId) => {
      let buildId = `${(Date.now() - ageMs).toString(16)}-0123456789abcdef`
      if (editorId) buildId = `${editorId}-${buildId}`
      await fs.promises.mkdir(
        Path.join(ctx.outputDir, 'generated-files', buildId),
        { recursive: true }
      )
      return buildId
    }
  })

  afterEach(async ctx => {
    await fs.promises.rm(ctx.root, { recursive: true, force: true })
  })

  describe('saveOutputFiles', () => {
    beforeEach(ctx => {
      ctx.save = (buildId, outputFiles = []) =>
        ctx.OutputCacheManager.promises.saveOutputFiles(
          { request: { buildId }, stats: {}, timings: {} },
          outputFiles,
          Path.join(ctx.root, 'compiles', NAME),
          ctx.outputDir
        )
    })

    it('should record the build', async ctx => {
      const { buildId } = await ctx.save()
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })

    it('should keep the newest builds of the compile', async ctx => {
      const oldest = await ctx.writeBuild(20 * MINUTE)
      const previous = await ctx.writeBuild(10 * MINUTE)
      ctx.CompileState.addBuild(NAME, oldest)
      ctx.CompileState.addBuild(NAME, previous)
      const { buildId } = await ctx.save()
      expect(ctx.getBuilds(NAME)).to.deep.equal([previous, buildId])
      expect(
        fs.existsSync(Path.join(ctx.outputDir, 'generated-files', oldest))
      ).to.equal(false)
    })

    it('should keep the build it saves, even when it is not the newest', async ctx => {
      // A web server with a clock behind the others makes an older build id.
      ctx.CompileState.addBuild(NAME, await ctx.writeBuild(5 * MINUTE))
      ctx.CompileState.addBuild(NAME, await ctx.writeBuild(1 * MINUTE))
      const buildId = `${(Date.now() - 10 * MINUTE).toString(16)}-0123456789abcdef`
      await ctx.save(buildId)
      expect(ctx.getBuilds(NAME)).to.include(buildId)
    })

    it('should record the build of a failed save', async ctx => {
      // For the disk cleanup to remove what the save left.
      const buildId = `${Date.now().toString(16)}-0123456789abcdef`
      await expect(ctx.save(buildId, [{ path: 'missing.pdf' }])).to.be.rejected
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })

    it('should record the build of a save that failed during an expiry', async ctx => {
      await ctx.writeBuild(100 * MINUTE)
      const buildId = `${Date.now().toString(16)}-0123456789abcdef`
      const expiry = ctx.OutputCacheManager.promises.expireOutputFiles(
        ctx.outputDir,
        []
      )
      await expect(ctx.save(buildId, [{ path: 'missing.pdf' }])).to.be.rejected
      await expiry
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })

    it('should record a build saved during an expiry', async ctx => {
      await ctx.writeBuild(100 * MINUTE)
      const buildId = `${Date.now().toString(16)}-0123456789abcdef`
      const expiry = ctx.OutputCacheManager.promises.expireOutputFiles(
        ctx.outputDir,
        []
      )
      await ctx.save(buildId)
      await expiry
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })
  })

  describe('in a disk cleanup round', () => {
    beforeEach(async ctx => {
      vi.doMock('../../../app/js/CompileManager', () => ({
        default: { promises: { clearProject: async () => {} } },
      }))
      vi.doMock('../../../app/js/UrlCache', () => ({
        default: { promises: { clearProject: async () => {} } },
      }))
      ctx.DiskCleanup = await import('../../../app/js/DiskCleanup.js')
    })

    it('should remove the builds past their maximum age', async ctx => {
      ctx.CompileState.addBuild(NAME, await ctx.writeBuild(100 * MINUTE))
      ctx.CompileState.addBuild(NAME, await ctx.writeBuild(10 * MINUTE))
      vi.spyOn(fs.promises, 'statfs').mockResolvedValue({
        blocks: 100,
        bavail: 50,
        bsize: 4096,
      })
      await ctx.DiskCleanup.runRound()
      const builds = await fs.promises.readdir(
        Path.join(ctx.outputDir, 'generated-files')
      )
      expect(builds).to.have.length(1)
      const age = Date.now() - parseInt(builds[0].split('-')[0], 16)
      expect(age).to.be.within(10 * MINUTE, 11 * MINUTE)
    })

    it('should remove the whole output dir with the last saved build', async ctx => {
      ctx.CompileState.addBuild(NAME, await ctx.writeBuild(100 * MINUTE))
      ctx.CompileState.addRestoredBuild(
        NAME,
        await ctx.writeBuild(10 * MINUTE, EDITOR_ID)
      )
      await fs.promises.mkdir(Path.join(ctx.outputDir, 'content'))
      vi.spyOn(fs.promises, 'statfs').mockResolvedValue({
        blocks: 100,
        bavail: 50,
        bsize: 4096,
      })
      await ctx.DiskCleanup.runRound()
      expect(fs.existsSync(ctx.outputDir)).to.equal(false)
      expect([...ctx.CompileState.entries()]).to.deep.equal([])
    })
  })

  describe('addBuildUnqueued', () => {
    it('should record the build and expire the ones it pushes out', async ctx => {
      const old = await ctx.writeBuild(100 * MINUTE)
      ctx.CompileState.addBuild(NAME, old)
      const buildId = `${Date.now().toString(16)}-0123456789abcdef`
      await ctx.OutputCacheManager.promises.addBuildUnqueued(
        ctx.outputDir,
        buildId
      )
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
      expect(
        fs.existsSync(Path.join(ctx.outputDir, 'generated-files', old))
      ).to.equal(false)
    })
  })

  describe('addRestoredBuildUnqueued', () => {
    it('should keep one restored build and the saved builds', async ctx => {
      const saved = await ctx.writeBuild(20 * MINUTE)
      const previous = await ctx.writeBuild(10 * MINUTE, EDITOR_ID)
      ctx.CompileState.addBuild(NAME, saved)
      ctx.CompileState.addRestoredBuild(NAME, previous)
      const buildId = await ctx.writeBuild(30 * MINUTE, OTHER_EDITOR_ID)
      await ctx.OutputCacheManager.promises.addRestoredBuildUnqueued(
        ctx.outputDir,
        buildId
      )
      const builds = await fs.promises.readdir(
        Path.join(ctx.outputDir, 'generated-files')
      )
      expect(builds.sort()).to.deep.equal([buildId, saved].sort())
      expect(ctx.getBuilds(NAME)).to.deep.equal([saved])
    })
  })

  describe('saveOutputFiles with a restored build', () => {
    it('should remove the restored builds', async ctx => {
      const restored = await ctx.writeBuild(30 * MINUTE, EDITOR_ID)
      ctx.CompileState.addRestoredBuild(NAME, restored)
      const { buildId } = await ctx.OutputCacheManager.promises.saveOutputFiles(
        { request: {}, stats: {}, timings: {} },
        [],
        Path.join(ctx.root, 'compiles', NAME),
        ctx.outputDir
      )
      const builds = await fs.promises.readdir(
        Path.join(ctx.outputDir, 'generated-files')
      )
      expect(builds).to.deep.equal([buildId])
    })
  })

  describe('expireOutputFiles', () => {
    it('should expire the given builds', async ctx => {
      const expired = await ctx.writeBuild(30 * MINUTE)
      const buildId = await ctx.writeBuild(10 * MINUTE)
      ctx.CompileState.addBuild(NAME, expired)
      ctx.CompileState.addBuild(NAME, buildId)
      await ctx.OutputCacheManager.promises.expireOutputFiles(ctx.outputDir, [
        expired,
      ])
      const builds = await fs.promises.readdir(
        Path.join(ctx.outputDir, 'generated-files')
      )
      expect(builds).to.deep.equal([buildId])
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })

    it('should remove the output dir with the last build', async ctx => {
      const buildId = await ctx.writeBuild(10 * MINUTE)
      ctx.CompileState.addBuild(NAME, buildId)
      await fs.promises.mkdir(Path.join(ctx.outputDir, 'content'))
      await ctx.OutputCacheManager.promises.expireOutputFiles(ctx.outputDir, [
        buildId,
      ])
      expect(fs.existsSync(ctx.outputDir)).to.equal(false)
      expect(ctx.getBuilds(NAME)).to.deep.equal([])
    })

    it('should keep the last build recorded when the output dir stays', async ctx => {
      const buildId = await ctx.writeBuild(10 * MINUTE)
      ctx.CompileState.addBuild(NAME, buildId)
      const realRm = fs.promises.rm
      vi.spyOn(fs.promises, 'rm').mockImplementation(async (path, options) => {
        if (path === ctx.outputDir) throw new Error('EIO')
        await realRm(path, options)
      })
      await expect(
        ctx.OutputCacheManager.promises.expireOutputFiles(ctx.outputDir, [
          buildId,
        ])
      ).to.be.rejectedWith('EIO')
      expect(ctx.getBuilds(NAME)).to.deep.equal([buildId])
    })

    it('should keep the output dir while a build is left', async ctx => {
      const buildId = await ctx.writeBuild(10 * MINUTE)
      ctx.CompileState.addBuild(NAME, buildId)
      await ctx.OutputCacheManager.promises.expireOutputFiles(ctx.outputDir, [])
      expect(
        fs.existsSync(Path.join(ctx.outputDir, 'generated-files', buildId))
      ).to.be.true
    })
  })
})
