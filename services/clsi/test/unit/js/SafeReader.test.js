import { vi, expect, describe, beforeEach, afterEach, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MODULE_PATH = '../../../app/js/SafeReader.js'

describe('SafeReader', () => {
  beforeEach(async ctx => {
    ctx.SafeReader = (await import(MODULE_PATH)).default
    ctx.dir = await fs.mkdtemp(Path.join(os.tmpdir(), 'safe-reader-test-'))
    ctx.root = Path.join(ctx.dir, 'root')
    await fs.mkdir(ctx.root)
    ctx.file = Path.join(ctx.root, 'file.txt')
  })

  afterEach(async ctx => {
    await fs.rm(ctx.dir, { recursive: true, force: true })
  })

  describe('readFile', () => {
    it('reads the start of a file up to the size', async ctx => {
      await fs.writeFile(ctx.file, 'abcdef')
      const { result, bytesRead } = await ctx.SafeReader.promises.readFile(
        ctx.root,
        'file.txt',
        4,
        'utf8'
      )
      expect(result).to.equal('abcd')
      expect(bytesRead).to.equal(4)
    })

    it('reads a file smaller than the size whole', async ctx => {
      await fs.writeFile(ctx.file, 'abcdef')
      const { result, bytesRead } = await ctx.SafeReader.promises.readFile(
        ctx.root,
        'file.txt',
        100,
        'utf8'
      )
      expect(result).to.equal('abcdef')
      expect(bytesRead).to.equal(6)
    })

    it('reads a file in a subdirectory', async ctx => {
      await fs.mkdir(Path.join(ctx.root, 'sub'))
      await fs.writeFile(Path.join(ctx.root, 'sub/file.txt'), 'abcdef')
      const { result } = await ctx.SafeReader.promises.readFile(
        ctx.root,
        'sub/file.txt',
        100,
        'utf8'
      )
      expect(result).to.equal('abcdef')
    })

    it('rejects a path outside the root', async ctx => {
      for (const relPath of [
        '../outside.txt',
        'sub/../../outside.txt',
        '/etc/passwd',
      ]) {
        await expect(
          ctx.SafeReader.promises.readFile(ctx.root, relPath, 100, 'utf8')
        ).to.be.rejectedWith('path is outside root directory')
      }
    })

    it('passes an error thrown while reading to the callback exactly once', async ctx => {
      await fs.writeFile(ctx.file, 'abcdef')
      const callback = vi.fn()
      ctx.SafeReader.readFile(ctx.root, 'file.txt', -1, 'utf8', callback)
      await vi.waitFor(() => expect(callback).toHaveBeenCalled())
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback.mock.calls[0][0]).toBeInstanceOf(Error)
    })
  })

  describe('resolveBeneath', () => {
    beforeEach(ctx => {
      ctx.resolve = relPath =>
        new Promise((resolve, reject) => {
          ctx.SafeReader.resolveBeneath(ctx.root, relPath, (err, file) =>
            err ? reject(err) : resolve(file)
          )
        })
    })

    it('resolves a path beneath real directories', async ctx => {
      await fs.mkdir(Path.join(ctx.root, 'sub'))
      expect(await ctx.resolve('sub/file.txt')).to.equal(
        Path.join(ctx.root, 'sub/file.txt')
      )
    })

    it('resolves to null through a symlinked directory', async ctx => {
      await fs.symlink(ctx.dir, Path.join(ctx.root, 'link'))
      expect(await ctx.resolve('link/file.txt')).to.equal(null)
    })

    it('resolves to null through a missing directory', async ctx => {
      expect(await ctx.resolve('missing/file.txt')).to.equal(null)
    })

    it('rejects a path outside the root', async ctx => {
      await expect(ctx.resolve('../outside.txt')).to.be.rejectedWith(
        'path is outside root directory'
      )
    })
  })

  describe('readFileTail', () => {
    it('reads the end of a file up to the size', async ctx => {
      await fs.writeFile(ctx.file, 'abcdef')
      const { result, bytesRead } = await ctx.SafeReader.promises.readFileTail(
        ctx.root,
        'file.txt',
        4,
        'utf8'
      )
      expect(result).to.equal('cdef')
      expect(bytesRead).to.equal(4)
    })

    it('reads a file smaller than the size whole', async ctx => {
      await fs.writeFile(ctx.file, 'abcdef')
      const { result, bytesRead } = await ctx.SafeReader.promises.readFileTail(
        ctx.root,
        'file.txt',
        100,
        'utf8'
      )
      expect(result).to.equal('abcdef')
      expect(bytesRead).to.equal(6)
    })

    it('reads an empty file', async ctx => {
      await fs.writeFile(ctx.file, '')
      const { result, bytesRead } = await ctx.SafeReader.promises.readFileTail(
        ctx.root,
        'file.txt',
        4,
        'utf8'
      )
      expect(result).to.equal('')
      expect(bytesRead).to.equal(0)
    })

    it('reads a missing file as empty', async ctx => {
      const { result, bytesRead } = await ctx.SafeReader.promises.readFileTail(
        ctx.root,
        'file.txt',
        4,
        'utf8'
      )
      expect(result).to.equal('')
      expect(bytesRead).to.equal(0)
    })
  })

  describe('what a run can leave in the compile dir', () => {
    for (const method of ['readFile', 'readFileTail']) {
      describe(method, () => {
        // a plain read must reach the secret, or the test passes on a broken fixture
        async function expectSafeReadEmpty(ctx, relPath) {
          expect(
            await fs.readFile(Path.join(ctx.root, relPath), 'utf8')
          ).to.equal('secret')
          const { result, bytesRead } = await ctx.SafeReader.promises[method](
            ctx.root,
            relPath,
            100,
            'utf8'
          )
          expect(result).to.equal('')
          expect(bytesRead).to.equal(0)
        }

        it('reads a symlink as empty, not its target', async ctx => {
          const target = Path.join(ctx.dir, 'target.txt')
          await fs.writeFile(target, 'secret')
          await fs.symlink(target, ctx.file)
          await expectSafeReadEmpty(ctx, 'file.txt')
        })

        it('does not read through a symlinked directory', async ctx => {
          const outside = Path.join(ctx.dir, 'outside')
          await fs.mkdir(outside)
          await fs.writeFile(Path.join(outside, 'secret'), 'secret')
          await fs.symlink(outside, Path.join(ctx.root, 'link'))
          await expectSafeReadEmpty(ctx, 'link/secret')
        })

        it('does not read through a symlinked directory further down', async ctx => {
          const outside = Path.join(ctx.dir, 'outside')
          await fs.mkdir(outside)
          await fs.writeFile(Path.join(outside, 'secret'), 'secret')
          await fs.mkdir(Path.join(ctx.root, 'sub'))
          await fs.symlink(outside, Path.join(ctx.root, 'sub/link'))
          await expectSafeReadEmpty(ctx, 'sub/link/secret')
        })

        it('reads a directory as empty', async ctx => {
          await fs.mkdir(ctx.file)
          const { result, bytesRead } = await ctx.SafeReader.promises[method](
            ctx.root,
            'file.txt',
            100,
            'utf8'
          )
          expect(result).to.equal('')
          expect(bytesRead).to.equal(0)
        })

        it('reads a FIFO as empty without waiting for a writer', async ctx => {
          await execFileAsync('mkfifo', [ctx.file])
          const { result, bytesRead } = await ctx.SafeReader.promises[method](
            ctx.root,
            'file.txt',
            100,
            'utf8'
          )
          expect(result).to.equal('')
          expect(bytesRead).to.equal(0)
        })
      })
    }
  })
})
