import { beforeEach, describe, expect, it, vi } from 'vitest'

// Phase-4 regression tests for the wakatime heartbeat endpoints — pinning
// 0e9b2461d1 (silent no-op heartbeats when the user never linked WakaTime:
// ServiceNotConfiguredError must answer 202 WITHOUT logging, so installs
// that don't use WakaTime stay quiet) plus the bulk/404/spoofing contracts.

const { getLoggedInUserId, sendHeartbeat, sendHeartbeatsBulk, projectById } = vi.hoisted(
  () => ({
    getLoggedInUserId: vi.fn(),
    sendHeartbeat: vi.fn(),
    sendHeartbeatsBulk: vi.fn(),
    projectById: vi.fn(),
  })
)

vi.mock('../../../../../app/src/Features/Authentication/SessionManager.mjs', () => ({
  default: { getLoggedInUserId },
}))
vi.mock('../../../../../app/src/models/Project.mjs', () => ({
  Project: { findById: projectById },
}))
vi.mock('../../../app/src/WakaTimeApiClient.mjs', () => ({
  default: { sendHeartbeat, sendHeartbeatsBulk },
}))
vi.mock('../../../app/models/wakaTimeUserCredentials.mjs', () => ({
  WakaTimeUserCredentials: {},
}))

const WakaTimeController = (await import('../../../app/src/WakaTimeController.mjs')).default
const { ServiceNotConfiguredError } = await import(
  '../../../../../app/src/Features/Errors/Errors.js'
)
const logger = (await import('@overleaf/logger')).default

let res
beforeEach(() => {
  vi.resetAllMocks()
  getLoggedInUserId.mockReturnValue('user-1')
  res = {
    sendStatus: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  }
  res.status.mockReturnValue({ json: res.json })
})

function reqFor(body = {}, params = { project_id: 'p1' }) {
  return { body, params, session: {} }
}

function projectFound(name = 'Real Project') {
  projectById.mockReturnValue({ exec: () => Promise.resolve({ name }) })
}

describe('WakaTimeController.heartbeat', () => {
  it('answers 202 and injects the real project name server-side', async () => {
    projectFound()
    sendHeartbeat.mockResolvedValue({})
    await WakaTimeController.heartbeat(reqFor({ project: 'spoofed', file: 'x.tex' }), res)
    expect(res.sendStatus).toHaveBeenCalledWith(202)
    expect(sendHeartbeat).toHaveBeenCalledWith('user-1', {
      project: 'Real Project',
      file: 'x.tex',
    })
  })

  it('404s for an unknown project without touching the API client', async () => {
    projectById.mockReturnValue({ exec: () => Promise.resolve(null) })
    await WakaTimeController.heartbeat(reqFor(), res)
    expect(res.sendStatus).toHaveBeenCalledWith(404)
    expect(sendHeartbeat).not.toHaveBeenCalled()
  })

  it('REGRESSION 0e9b2461d1: unconfigured WakaTime is a silent 202 (no error logs)', async () => {
    projectFound()
    sendHeartbeat.mockRejectedValue(new ServiceNotConfiguredError('no credentials'))
    await WakaTimeController.heartbeat(reqFor(), res)
    expect(res.sendStatus).toHaveBeenCalledWith(202)
    // the whole point of the fix: no logger.error lines per heartbeat
    expect(logger.error).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('still logs and surfaces status for REAL failures', async () => {
    projectFound()
    // a plain Error carries no OError info → sendError falls back to 500
    sendHeartbeat.mockRejectedValue(new Error('upstream exploded'))
    await WakaTimeController.heartbeat(reqFor(), res)
    expect(res.status).toHaveBeenCalledWith(500)
    expect(res.json).toHaveBeenCalledWith({ message: 'upstream exploded' })
    expect(logger.error).toHaveBeenCalled()
  })
})

describe('WakaTimeController.heartbeatsBulk', () => {
  it('204s an empty batch without touching the API client', async () => {
    await WakaTimeController.heartbeatsBulk(reqFor([]), res)
    expect(res.sendStatus).toHaveBeenCalledWith(204)
    expect(sendHeartbeatsBulk).not.toHaveBeenCalled()
  })

  it('400s a batch over MAX_BULK_HEARTBEATS (50)', async () => {
    const batch = Array.from({ length: 51 }, (_, i) => ({ file: `f${i}.tex` }))
    await WakaTimeController.heartbeatsBulk(reqFor(batch), res)
    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({ message: 'too many heartbeats in one batch' })
    expect(sendHeartbeatsBulk).not.toHaveBeenCalled()
  })

  it('accepts a full batch, injecting the real project name', async () => {
    projectFound('Bulk Project')
    sendHeartbeatsBulk.mockResolvedValue({})
    const batch = Array.from({ length: 50 }, (_, i) => ({ file: `f${i}.tex` }))
    await WakaTimeController.heartbeatsBulk(reqFor(batch), res)
    expect(res.sendStatus).toHaveBeenCalledWith(202)
    const [uid, heartbeats] = sendHeartbeatsBulk.mock.calls[0]
    expect(uid).toBe('user-1')
    expect(heartbeats).toHaveLength(50)
    expect(heartbeats.every(h => h.project === 'Bulk Project')).toBe(true)
  })

  it('treats a non-array body as empty (204)', async () => {
    await WakaTimeController.heartbeatsBulk(reqFor({ not: 'an array' }), res)
    expect(res.sendStatus).toHaveBeenCalledWith(204)
  })
})
