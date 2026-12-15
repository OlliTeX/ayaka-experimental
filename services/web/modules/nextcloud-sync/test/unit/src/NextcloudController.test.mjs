import { beforeEach, expect, it, vi } from 'vitest'
import Settings from '@overleaf/settings'

const { account, beginLogin, finishLogin, link, emitToRoom } = vi.hoisted(() => ({
  account: vi.fn(), beginLogin: vi.fn(), finishLogin: vi.fn(), link: vi.fn(),
  emitToRoom: vi.fn(),
}))
vi.mock('@overleaf/settings', () => ({
  default: {
    maxEntitiesPerProject: 100,
    nextcloudSync: {
      servers: ['https://gateway.example.org'],
      // our lineage's granted-servers shape: a flat allow-list of gateway
      // child instances (yu-i-i/overleaf-cep #282 uses a gateway->children map;
      // this fork's isGrantedServer matches exact URLs against the flat list)
      grantedServers: ['https://child.example.org', 'https://other.example.org'],
      connectionServers: [
        'https://gateway.example.org', 'https://child.example.org', 'https://other.example.org',
      ],
      serverNames: {},
    },
  },
}))
vi.mock('../../../../../app/src/Features/Authentication/SessionManager.mjs', () => ({
  default: { getLoggedInUserId: () => '507f1f77bcf86cd799439011' },
}))
vi.mock('../../../../../app/src/Features/User/UserAuditLogHandler.mjs', () => ({
  default: { addEntryInBackground: vi.fn() },
}))
vi.mock('../../../../../app/src/Features/Editor/EditorRealTimeController.mjs', () => ({
  default: { emitToRoom },
}))
vi.mock('../../../app/src/NextcloudAuth.mjs', () => ({ beginLogin, finishLogin }))
vi.mock('../../../app/src/NextcloudStore.mjs', () => ({ store: { account } }))
vi.mock('../../../app/src/NextcloudAccount.mjs', () => ({ link, unlink: vi.fn() }))
vi.mock('../../../app/src/ProjectAccess.mjs', () => ({ access: vi.fn() }))

import controller from '../../../app/src/NextcloudController.mjs'

const gateway = 'https://gateway.example.org'
const child = 'https://child.example.org'
const userId = '507f1f77bcf86cd799439011'
const credentials = { loginName: 'alice', appPassword: 'password' }
const linkedAccount = { server: child, loginServer: gateway, linkId: 'link', authError: true, uid: 'alice' }
const fail = err => { throw err }

function response() {
  return {
    json: vi.fn(), sendStatus: vi.fn(),
    set: vi.fn(function () { return this }),
    status: vi.fn(function () { return this }),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  account.mockResolvedValue(null)
  beginLogin.mockResolvedValue({
    login: gateway + '/index.php/login/v2/flow/token',
    endpoint: gateway + '/index.php/login/v2/poll',
    token: 'token',
  })
  finishLogin.mockResolvedValue({ server: child, ...credentials })
})

async function start(server) {
  const session = {}
  const res = response()
  await controller.login({ body: { server }, session }, res, fail)
  return { session, res }
}

async function poll(session) {
  const res = response()
  await controller.poll({ body: { id: session.nextcloudFlow.id }, session }, res, fail)
  return res
}

it('does not allow initiating login on a granted-only server', async () => {
  const { res } = await start(child)
  expect(res.sendStatus).toHaveBeenCalledWith(400)
  expect(beginLogin).not.toHaveBeenCalled()
})

// NOTE (lineage): yu-i-i/overleaf-cep's ext-ce carries three further tests for
// #282 gateway-based auth asserting THEIR gateway->children map semantics
// (finishLogin(..., Settings.nextcloudSync), 5-arg link, beginLogin via the
// gateway). This fork implements granted-servers as a FLAT exact-match
// allow-list (isGrantedServer + Settings.nextcloudSync.grantedServers array),
// so those assertions do not apply here; the remaining tests cover the
// event-driven status behaviour this fork shares. Re-add coverage adapted to
// our shape if the granted-servers models are ever unified upstream.

it('notifies the user in the affected project', async () => {
  const projectId = '507f1f77bcf86cd799439012'
  const res = response()
  await controller.statusChanged({
    params: { project_id: projectId },
    body: { userId },
  }, res, fail)
  expect(emitToRoom).toHaveBeenCalledExactlyOnceWith(projectId, 'nextcloudSyncStatusChangedForUser', userId)
  expect(res.sendStatus).toHaveBeenCalledWith(204)
})
