import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'

const ObjectId = mongodb.ObjectId

const MODULE_PATH =
  '../../../../app/src/Features/ThirdPartyDataStore/TpdsOverLimitTracker.mjs'

describe('TpdsOverLimitTracker', function () {
  beforeEach(async function (ctx) {
    ctx.projectId = new ObjectId()
    ctx.key = `tpds:over-limit:{${ctx.projectId}}`
    ctx.rclient = {
      exists: sinon.stub().resolves(0),
      set: sinon.stub().resolves('OK'),
      del: sinon.stub().resolves(1),
    }

    vi.doMock('../../../../app/src/infrastructure/RedisWrapper', () => ({
      default: { client: () => ctx.rclient },
    }))

    ctx.TpdsOverLimitTracker = (await import(MODULE_PATH)).default
  })

  describe('isProjectOverLimit', function () {
    it('returns false when no marker is set', async function (ctx) {
      const result = await ctx.TpdsOverLimitTracker.isProjectOverLimit(
        ctx.projectId
      )
      expect(result).to.be.false
      expect(ctx.rclient.exists).to.have.been.calledWith(ctx.key)
    })

    it('returns true when a marker is set', async function (ctx) {
      ctx.rclient.exists.resolves(1)
      const result = await ctx.TpdsOverLimitTracker.isProjectOverLimit(
        ctx.projectId
      )
      expect(result).to.be.true
    })

    it('fails open on a redis error', async function (ctx) {
      ctx.rclient.exists.rejects(new Error('redis down'))
      const result = await ctx.TpdsOverLimitTracker.isProjectOverLimit(
        ctx.projectId
      )
      expect(result).to.be.false
    })
  })

  describe('markProjectOverLimit', function () {
    it('sets the marker with a TTL', async function (ctx) {
      await ctx.TpdsOverLimitTracker.markProjectOverLimit(ctx.projectId)
      expect(ctx.rclient.set).to.have.been.calledWith(
        ctx.key,
        '1',
        'EX',
        ctx.TpdsOverLimitTracker.OVER_LIMIT_TTL_SECONDS
      )
    })

    it('swallows redis errors', async function (ctx) {
      ctx.rclient.set.rejects(new Error('redis down'))
      await ctx.TpdsOverLimitTracker.markProjectOverLimit(ctx.projectId)
    })
  })

  describe('clearProjectOverLimit', function () {
    it('deletes the marker', async function (ctx) {
      await ctx.TpdsOverLimitTracker.clearProjectOverLimit(ctx.projectId)
      expect(ctx.rclient.del).to.have.been.calledWith(ctx.key)
    })

    it('swallows redis errors', async function (ctx) {
      ctx.rclient.del.rejects(new Error('redis down'))
      await ctx.TpdsOverLimitTracker.clearProjectOverLimit(ctx.projectId)
    })
  })
})
