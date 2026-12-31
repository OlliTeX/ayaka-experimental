import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const modulePath = '../../../../app/src/infrastructure/QueueWorkers.mjs'

describe('QueueWorkers', function () {
  beforeEach(async function (ctx) {
    ctx.queues = new Map()
    ctx.Queues = {
      getQueue: sinon.stub().callsFake(name => {
        if (!ctx.queues.has(name)) {
          ctx.queues.set(name, {
            name,
            process: sinon.stub(),
            pause: sinon.stub().resolves(),
            close: sinon.stub().resolves(),
          })
        }
        return ctx.queues.get(name)
      }),
    }
    ctx.BullQueues = {
      isQueueProcessingEnabled: sinon.stub().returns(true),
      registerQueueCleanup: sinon.stub(),
    }
    ctx.Features = { hasFeature: sinon.stub().returns(true) }

    vi.doMock('../../../../app/src/infrastructure/Queues.mjs', () => ({
      default: ctx.Queues,
    }))
    vi.doMock('../../../../app/src/infrastructure/BullQueues.mjs', () =>
      ctx.BullQueues
    )
    vi.doMock('../../../../app/src/infrastructure/Features.mjs', () => ({
      default: ctx.Features,
    }))
    vi.doMock(
      '../../../../app/src/Features/User/UserPostRegistrationAnalyticsManager.mjs',
      () => ({ default: { postRegistrationAnalytics: sinon.stub() } })
    )
    vi.doMock(
      '../../../../app/src/Features/Subscription/FeaturesUpdater.mjs',
      () => ({ default: { promises: { refreshFeatures: sinon.stub() } } })
    )
    vi.doMock('../../../../app/src/Features/Email/EmailHandler.mjs', () => ({
      default: { promises: { sendEmail: sinon.stub() } },
    }))
    vi.doMock('../../../../app/src/infrastructure/Modules.mjs', () => ({
      default: { promises: { hooks: { fire: sinon.stub() } } },
    }))

    ctx.QueueWorkers = (await import(modulePath)).default
  })

  it('uses the requested concurrency and shared queue cleanup', function (ctx) {
    const handler = sinon.stub().resolves()
    ctx.QueueWorkers.registerQueue('refresh-features', handler, {
      concurrency: 5,
    })

    const queue = ctx.queues.get('refresh-features')
    expect(ctx.Queues.getQueue).to.have.been.calledWith('refresh-features')
    expect(queue.process).to.have.been.calledWith(5, handler)
    expect(ctx.BullQueues.registerQueueCleanup).to.have.been.calledWith(queue)
  })

  it('does not register a worker when queue processing is disabled', function (ctx) {
    ctx.BullQueues.isQueueProcessingEnabled.returns(false)
    ctx.QueueWorkers.registerQueue('refresh-features', sinon.stub())

    expect(ctx.Queues.getQueue).not.to.have.been.called
    expect(ctx.BullQueues.registerQueueCleanup).not.to.have.been.called
  })

  it('keeps slow-job concurrency and omits the removed onboarding queue', function (ctx) {
    ctx.QueueWorkers.start()

    expect(ctx.queues.has('emails-onboarding')).to.equal(false)
    expect(ctx.queues.get('refresh-features').process.firstCall.args[0]).to.equal(
      5
    )
    expect(
      ctx.queues.get('project-notification').process.firstCall.args[0]
    ).to.equal(5)
  })
})
