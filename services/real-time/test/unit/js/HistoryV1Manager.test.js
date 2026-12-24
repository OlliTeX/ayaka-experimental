import sinon from 'sinon'
import { expect, vi, describe, beforeEach, it } from 'vitest'

const modulePath = '../../../app/js/HistoryV1Manager'

const HISTORY_ID = '42'
const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a7b'
const CHANGE = {
  operations: [{ pathname: 'main.tex', textOperation: [3, 'x'] }],
  timestamp: '2026-01-02T03:04:05.678Z',
  v2Authors: [null],
}

describe('HistoryV1Manager', function () {
  beforeEach(async function (ctx) {
    ctx.settings = {
      apis: {
        historyv1: {
          url: 'http://history-v1.example.com/api',
          user: 'staging',
          pass: 'password',
        },
      },
      maxUpdateSize: 7 * 1024 * 1024,
      applyHistoryOtTimeoutMs: 1000,
    }
    ctx.fetchJson = sinon.stub()
    ctx.RequestFailedError = class RequestFailedError extends Error {
      constructor(response) {
        super('request failed')
        this.response = response
      }
    }

    vi.doMock('@overleaf/settings', () => ({ default: ctx.settings }))
    vi.doMock('@overleaf/fetch-utils', () => ({
      fetchJson: ctx.fetchJson,
      RequestFailedError: ctx.RequestFailedError,
    }))
    vi.doMock('@overleaf/logger', () => ({
      default: { warn: sinon.stub(), error: sinon.stub() },
    }))
    vi.doMock('@overleaf/metrics', () => ({
      default: { inc: (ctx.inc = sinon.stub()) },
    }))

    ctx.HistoryV1Manager = (await import(modulePath)).default
    ctx.apply = () =>
      ctx.HistoryV1Manager.applyChange(HISTORY_ID, PROJECT_ID, 7, CHANGE)
  })

  describe('a transport fault', function () {
    it('is retried, and the change lands', async function (ctx) {
      ctx.fetchJson.onFirstCall().rejects(new Error('ECONNREFUSED'))
      ctx.fetchJson.resolves({
        status: 'applied',
        latestVersion: 8,
        change: CHANGE,
      })

      expect(await ctx.apply()).to.deep.equal({
        status: 'applied',
        latestVersion: 8,
        change: CHANGE,
      })
      expect(ctx.fetchJson).to.have.been.calledTwice
    })

    it('passes back the change the lost attempt wrote', async function (ctx) {
      const written = {
        ...CHANGE,
        operations: [{ pathname: 'main.tex', noOp: true }],
      }
      ctx.fetchJson.onFirstCall().rejects(new Error('ECONNRESET'))
      ctx.fetchJson.resolves({
        status: 'dedupe',
        latestVersion: 8,
        change: written,
      })

      expect(await ctx.apply()).to.deep.equal({
        status: 'dedupe',
        latestVersion: 8,
        change: written,
      })
    })

    it('is retried a bounded number of times inside the deadline', async function (ctx) {
      ctx.fetchJson.rejects(new Error('ECONNREFUSED'))

      await expect(ctx.apply()).to.be.rejectedWith(/timeout/)

      // Backoff from 100ms, doubling, capped at 1s: a 1s deadline allows only
      // a handful of attempts.
      expect(ctx.fetchJson.callCount).to.be.at.most(8)
      expect(ctx.fetchJson.callCount).to.be.at.least(2)
    })

    it('waits between attempts', async function (ctx) {
      ctx.fetchJson.onFirstCall().rejects(new Error('ECONNREFUSED'))
      ctx.fetchJson.resolves({ status: 'applied', latestVersion: 8 })
      const before = Date.now()

      await ctx.apply()

      expect(Date.now() - before).to.be.at.least(90)
    })

    it('resolves to what the retry finds when the first connection drops, counting the retry once', async function (ctx) {
      // A drop after history committed looks like one before it; the retry
      // tells them apart.
      ctx.fetchJson.onFirstCall().rejects(new Error('ECONNRESET'))
      ctx.fetchJson
        .onSecondCall()
        .resolves({ status: 'dedupe', latestVersion: 9 })

      expect(await ctx.apply()).to.deep.equal({
        status: 'dedupe',
        latestVersion: 9,
      })
      expect(ctx.fetchJson).to.have.been.calledTwice
      const retryCalls = ctx.inc
        .getCalls()
        .filter(call => call.calledWith('history_ot_apply_change_retry'))
      expect(retryCalls).to.have.length(1)
    })

    it('answers with a coded timeout, counted once, when a single attempt outlasts the deadline', async function (ctx) {
      // One slow attempt is the only shape that reaches the metric: the retries
      // case above exits at the deadline check, which counts nothing.
      ctx.settings.applyHistoryOtTimeoutMs = 50
      ctx.fetchJson.callsFake(
        () =>
          new Promise((resolve, reject) => {
            setTimeout(() => reject(new Error('ECONNRESET')), 100)
          })
      )

      let error
      try {
        await ctx.apply()
      } catch (err) {
        error = err
      }

      expect(error.info.code).to.equal('HistoryTimeout')
      expect(ctx.fetchJson).to.have.been.calledOnce
      const timeoutCalls = ctx.inc
        .getCalls()
        .filter(call => call.calledWith('history_ot_apply_change_timeout'))
      expect(timeoutCalls).to.have.length(1)
    })
  })

  describe('a response', function () {
    it('is not retried, whatever it says', async function (ctx) {
      ctx.fetchJson.rejects(new ctx.RequestFailedError({ status: 500 }))

      await expect(ctx.apply()).to.be.rejected

      expect(ctx.fetchJson).to.have.been.calledOnce
    })

    it('reports a 403 from history as history being unavailable', async function (ctx) {
      // history-v1 answers 403 for a request it will not serve at all, which
      // says nothing about the change.
      ctx.fetchJson.rejects(new ctx.RequestFailedError({ status: 403 }))

      const error = await ctx.apply().then(
        () => null,
        error => error
      )

      expect(error.info.code).to.equal('HistoryUnavailable')
    })
  })
})
