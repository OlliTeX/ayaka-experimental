import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const modulePath =
  '../../../../app/src/Features/HealthCheck/HealthCheckController.mjs'

describe('HealthCheckController', function () {
  beforeEach(async function (ctx) {
    ctx.settings = { maxActiveHandles: 2 }
    ctx.logger = { err: sinon.stub(), debug: sinon.stub() }
    vi.doMock('@overleaf/settings', () => ({ default: ctx.settings }))
    vi.doMock('@overleaf/logger', () => ({ default: ctx.logger }))
    ctx.HealthCheckController = (await import(modulePath)).default
  })

  it('reports shutdown only for web and api services', function (ctx) {
    const { shouldReportShutdown } = ctx.HealthCheckController
    expect(shouldReportShutdown(['web'])).to.equal(true)
    expect(shouldReportShutdown(['api'])).to.equal(true)
    expect(shouldReportShutdown(['web', 'api'])).to.equal(true)
    expect(shouldReportShutdown(['clsi'])).to.equal(false)
    expect(shouldReportShutdown([])).to.equal(false)
  })

  it('skips the active-handle check when it is disabled', function (ctx) {
    ctx.settings.maxActiveHandles = 0
    const next = sinon.stub()
    ctx.HealthCheckController.checkActiveHandles({}, {}, next)
    expect(next).to.have.been.calledOnce
    expect(ctx.logger.debug).not.to.have.been.called
  })

  it('fails when active handles exceed the configured limit', function (ctx) {
    const original = process._getActiveHandles
    process._getActiveHandles = () => new Array(3).fill({})
    const res = { sendStatus: sinon.stub() }
    const next = sinon.stub()
    try {
      ctx.HealthCheckController.checkActiveHandles({}, res, next)
      expect(res.sendStatus).to.have.been.calledWith(500)
      expect(next).not.to.have.been.called
      expect(ctx.logger.err).to.have.been.calledOnce
    } finally {
      process._getActiveHandles = original
    }
  })

  it('allows active handles at or below the configured limit', function (ctx) {
    const original = process._getActiveHandles
    process._getActiveHandles = () => new Array(2).fill({})
    const next = sinon.stub()
    try {
      ctx.HealthCheckController.checkActiveHandles({}, {}, next)
      expect(next).to.have.been.calledOnce
      expect(ctx.logger.debug).to.have.been.calledOnce
    } finally {
      process._getActiveHandles = original
    }
  })
})
