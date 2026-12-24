import { vi, describe, beforeEach, it, expect } from 'vitest'
import sinon from 'sinon'

describe('DownloadLimit', () => {
  beforeEach(async ctx => {
    ctx.Metrics = { gauge: sinon.stub() }
    vi.resetModules()
    vi.doMock('@overleaf/settings', () => ({
      default: { maxConcurrentDownloads: 2 },
    }))
    vi.doMock('@overleaf/metrics', () => ({ default: ctx.Metrics }))
    ctx.DownloadLimit = await import('../../../app/js/DownloadLimit.js')
    ctx.started = []
    ctx.finish = []
    ctx.download = name =>
      ctx.DownloadLimit.limitDownload(
        () =>
          new Promise(resolve => {
            ctx.started.push(name)
            ctx.finish.push(() => resolve(name))
          })
      )
  })

  it('runs as many downloads at once as the limit allows', async ctx => {
    ctx.download('a')
    ctx.download('b')
    ctx.download('c')
    await new Promise(resolve => setImmediate(resolve))
    expect(ctx.started).to.deep.equal(['a', 'b'])
  })

  it('starts the next download once one is done', async ctx => {
    const a = ctx.download('a')
    ctx.download('b')
    const c = ctx.download('c')
    await new Promise(resolve => setImmediate(resolve))
    ctx.finish[0]()
    expect(await a).to.equal('a')
    await new Promise(resolve => setImmediate(resolve))
    expect(ctx.started).to.deep.equal(['a', 'b', 'c'])
    ctx.finish[2]()
    expect(await c).to.equal('c')
  })

  it('frees its slot when a download fails', async ctx => {
    const failed = ctx.DownloadLimit.limitDownload(async () => {
      throw new Error('boom')
    })
    await expect(failed).to.be.rejectedWith('boom')
    ctx.download('a')
    ctx.download('b')
    await new Promise(resolve => setImmediate(resolve))
    expect(ctx.started).to.deep.equal(['a', 'b'])
  })

  it('records the downloads that wait once a download is done', async ctx => {
    const a = ctx.download('a')
    ctx.download('b')
    ctx.download('c')
    await new Promise(resolve => setImmediate(resolve))
    ctx.Metrics.gauge.resetHistory()
    ctx.finish[0]()
    await a
    expect(ctx.Metrics.gauge).to.have.been.calledWith('downloads_waiting', 0)
  })

  it('records no wait for a download that starts at once', async ctx => {
    ctx.download('a')
    await new Promise(resolve => setImmediate(resolve))
    expect(ctx.Metrics.gauge.lastCall.args).to.deep.equal([
      'downloads_waiting',
      0,
    ])
  })

  it('records the downloads that wait for a slot', async ctx => {
    ctx.download('a')
    ctx.download('b')
    ctx.download('c')
    await new Promise(resolve => setImmediate(resolve))
    expect(ctx.Metrics.gauge.lastCall.args).to.deep.equal([
      'downloads_waiting',
      1,
    ])
  })
})
