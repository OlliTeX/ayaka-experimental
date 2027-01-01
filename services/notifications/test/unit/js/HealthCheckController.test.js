import { afterEach, describe, expect, it, vi } from 'vitest'
import { ObjectId } from 'mongodb'

describe('HealthCheckController smoke test', () => {
  afterEach(() => {
    vi.doUnmock('@overleaf/settings')
    vi.doUnmock('@overleaf/fetch-utils')
    vi.doUnmock('../../../app/js/mongodb.ts')
  })

  it('finishes deleting the smoke-test notification before responding', async () => {
    let finishCleanup
    const cleanup = new Promise(resolve => {
      finishCleanup = resolve
    })
    const deleteOne = vi.fn().mockReturnValue(cleanup)
    let userId, notificationKey
    const fetchNothing = vi.fn(async (url, opts) => {
      if (opts.method === 'POST') {
        userId = url.pathname.split('/')[2]
        notificationKey = opts.json.key
      }
    })
    vi.doMock('@overleaf/settings', () => ({
      default: { internal: { notifications: { port: 3042 } } },
    }))
    vi.doMock('../../../app/js/mongodb.ts', () => ({
      db: { notifications: { deleteOne } },
      ObjectId,
    }))
    vi.doMock('@overleaf/fetch-utils', () => ({
      fetchNothing,
      fetchJson: vi.fn(async () => [
        {
          _id: new ObjectId().toString(),
          user_id: userId,
          key: notificationKey,
        },
      ]),
      RequestFailedError: class extends Error {},
    }))
    const { default: controller } =
      await import('../../../app/js/HealthCheckController.ts')
    const res = { sendStatus: vi.fn() }
    const next = vi.fn()
    controller.smokeTest({}, res, next)
    await vi.waitFor(() => expect(deleteOne).toHaveBeenCalledOnce())
    expect(deleteOne).toHaveBeenCalledWith({ user_id: new ObjectId(userId) })
    expect(res.sendStatus).not.toHaveBeenCalled()
    finishCleanup()
    await vi.waitFor(() => expect(res.sendStatus).toHaveBeenCalledWith(200))
    expect(next).not.toHaveBeenCalled()
  })
})
