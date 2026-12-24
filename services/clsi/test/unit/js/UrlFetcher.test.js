import { vi, describe, beforeEach, afterEach, it, expect } from 'vitest'
import sinon from 'sinon'
import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'
import { Readable } from 'node:stream'

describe('UrlFetcher', () => {
  beforeEach(async ctx => {
    ctx.tmp = fs.mkdtempSync(Path.join(os.tmpdir(), 'clsi-url-fetcher-'))
    ctx.limitDownload = sinon.stub().callsFake(download => download())
    ctx.timersStarted = 0
    ctx.fetchStream = sinon.stub().callsFake(async () => Readable.from(['x']))
    vi.resetModules()
    vi.doMock('@overleaf/settings', () => ({
      default: { apis: { clsiPerf: { host: 'perf.test' } } },
    }))
    vi.doMock('@overleaf/logger', () => ({ default: { warn: sinon.stub() } }))
    vi.doMock('@overleaf/metrics', () => ({
      default: {
        Timer: class {
          constructor() {
            ctx.timersStarted++
          }

          done() {}
        },
        inc: sinon.stub(),
        count: sinon.stub(),
      },
    }))
    vi.doMock('@overleaf/fetch-utils', () => ({
      fetchStream: ctx.fetchStream,
      RequestFailedError: class extends Error {},
    }))
    vi.doMock('../../../app/js/DownloadLimit.js', () => ({
      limitDownload: ctx.limitDownload,
    }))
    ctx.UrlFetcher = (await import('../../../app/js/UrlFetcher.js')).default
  })

  afterEach(ctx => {
    fs.rmSync(ctx.tmp, { recursive: true, force: true })
  })

  it('downloads within the shared download limit', async ctx => {
    const filePath = Path.join(ctx.tmp, 'file')
    await ctx.UrlFetcher.promises.pipeUrlToFileWithRetry(
      'http://filestore.test/project/p/file/f',
      null,
      filePath
    )
    expect(ctx.limitDownload).to.have.been.calledOnce
    expect(fs.readFileSync(filePath, 'utf-8')).to.equal('x')
  })

  it('takes a slot for each attempt', async ctx => {
    ctx.fetchStream.onFirstCall().rejects(new Error('reset'))
    await ctx.UrlFetcher.promises.pipeUrlToFileWithRetry(
      'http://filestore.test/project/p/file/f',
      null,
      Path.join(ctx.tmp, 'file')
    )
    expect(ctx.limitDownload).to.have.been.calledTwice
  })

  it('times a download from its start, not from its wait for a slot', async ctx => {
    ctx.limitDownload.callsFake(download => {
      ctx.timersBeforeStart = ctx.timersStarted
      return download()
    })
    await ctx.UrlFetcher.promises.pipeUrlToFileWithRetry(
      'http://filestore.test/project/p/file/f',
      null,
      Path.join(ctx.tmp, 'file')
    )
    expect(ctx.timersBeforeStart).to.equal(0)
    expect(ctx.timersStarted).to.equal(1)
  })
})
