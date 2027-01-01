import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('GracefulShutdown', () => {
  let GracefulShutdown, HealthCheckController, mongoClose, server, exit

  beforeEach(async () => {
    vi.useFakeTimers()
    mongoClose = vi.fn().mockResolvedValue(undefined)
    vi.doMock('@overleaf/settings', () => ({
      default: {
        internal: { notifications: { port: 3042 } },
        gracefulShutdownDelayInMs: 10000,
        gracefulShutdownTimeoutInMs: 45000,
      },
    }))
    vi.doMock('../../../app/js/mongodb.ts', () => ({
      mongoClient: { close: mongoClose },
      db: { notifications: {} },
      ObjectId: class {},
    }))
    GracefulShutdown = await import('../../../app/js/GracefulShutdown.js')
    HealthCheckController = (
      await import('../../../app/js/HealthCheckController.ts')
    ).default
    server = {
      close: vi.fn(),
      closeIdleConnections: vi.fn(),
      closeAllConnections: vi.fn(),
    }
    exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.doUnmock('@overleaf/settings')
    vi.doUnmock('../../../app/js/mongodb.ts')
  })

  it('fails readiness immediately, keeps liveness, then drains requests and Mongo', async () => {
    const res = { send: vi.fn(), sendStatus: vi.fn() }
    HealthCheckController.status({}, res)
    expect(res.send).toHaveBeenCalledWith('notifications is up')

    GracefulShutdown.handleShutdownSignal(server, 'SIGTERM')
    GracefulShutdown.handleShutdownSignal(server, 'SIGTERM')
    HealthCheckController.status({}, res)
    HealthCheckController.healthCheck({}, res)
    expect(res.sendStatus).toHaveBeenCalledWith(503)
    expect(res.send).toHaveBeenCalledWith('notifications is alive')
    expect(server.close).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(10000)
    expect(server.close).toHaveBeenCalledOnce()
    expect(server.closeIdleConnections).toHaveBeenCalledOnce()
    expect(mongoClose).not.toHaveBeenCalled()
    await server.close.mock.calls[0][0]()
    expect(mongoClose).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(100)
    expect(exit).toHaveBeenCalledWith(0)
    await vi.advanceTimersByTimeAsync(45000)
    expect(server.closeAllConnections).not.toHaveBeenCalled()
  })

  it('forces exit if requests do not drain', async () => {
    GracefulShutdown.handleShutdownSignal(server, 'SIGTERM')
    await vi.advanceTimersByTimeAsync(55000)
    expect(server.closeAllConnections).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(100)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('forces exit if Mongo cleanup does not finish', async () => {
    mongoClose.mockReturnValue(new Promise(() => {}))
    GracefulShutdown.handleShutdownSignal(server, 'SIGTERM')
    await vi.advanceTimersByTimeAsync(10000)
    server.close.mock.calls[0][0]()
    await vi.advanceTimersByTimeAsync(45100)
    expect(exit).toHaveBeenCalledWith(1)
  })

  it('exits with failure when Mongo cleanup fails', async () => {
    mongoClose.mockRejectedValue(new Error('close failed'))
    GracefulShutdown.handleShutdownSignal(server, 'SIGTERM')
    await vi.advanceTimersByTimeAsync(10000)
    await server.close.mock.calls[0][0]()
    await vi.advanceTimersByTimeAsync(100)
    expect(exit).toHaveBeenCalledWith(1)
  })
})
