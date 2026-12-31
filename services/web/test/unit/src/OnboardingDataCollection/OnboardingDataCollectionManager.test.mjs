import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const MODULE_PATH =
  '../../../../app/src/Features/OnboardingDataCollection/OnboardingDataCollectionManager.mjs'

describe('OnboardingDataCollectionManager', function () {
  beforeEach(async function (ctx) {
    ctx.OnboardingDataCollection = {
      findOneAndUpdate: sinon.stub().resolves({ _id: 'user-id' }),
    }

    vi.doMock('../../../../app/src/models/OnboardingDataCollection.mjs', () => ({
      default: {
        OnboardingDataCollection: ctx.OnboardingDataCollection,
        OnboardingDataCollectionSchema: { paths: {} },
      },
    }))

    ctx.manager = (await import(MODULE_PATH)).default
  })

  it('persists the newsletter preference with the other onboarding fields', async function (ctx) {
    await ctx.manager.upsertOnboardingDataCollection({
      userId: 'user-id',
      firstName: 'Ada',
      shouldReceiveUpdates: true,
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    })

    expect(ctx.OnboardingDataCollection.findOneAndUpdate).to.have.been.calledOnce
    const [filter, update, options] =
      ctx.OnboardingDataCollection.findOneAndUpdate.firstCall.args
    expect(filter).to.deep.equal({ _id: 'user-id' })
    expect(update.shouldReceiveUpdates).to.equal(true)
    expect(update.firstName).to.equal('Ada')
    expect(options).to.deep.equal({ upsert: true })
  })

  it('persists an explicit false newsletter preference', async function (ctx) {
    await ctx.manager.upsertOnboardingDataCollection({
      userId: 'user-id',
      shouldReceiveUpdates: false,
    })

    const update =
      ctx.OnboardingDataCollection.findOneAndUpdate.firstCall.args[1]
    expect(update.shouldReceiveUpdates).to.equal(false)
  })
})
