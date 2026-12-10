import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AutoaddInvitedHandler from '../../../../app/src/Features/Collaborators/AutoaddInvitedHandler.mjs'

// Dense coverage of the OIDC autoadd-invited handler (fork feature: pre-create
// Keycloak accounts for project-invited users). Everything is driven through the
// environment + a fetch stub — no network, no Keycloak needed.

const ENV_KEYS = [
  'ENABLE_OIDC_AUTOADD_INVITED',
  'EXTERNAL_AUTH',
  'OVERLEAF_OIDC_ISSUER',
  'OVERLEAF_OIDC_AUTHORIZATION_URL',
  'OVERLEAF_OIDC_CLIENT_ID',
  'OVERLEAF_OIDC_CLIENT_SECRET',
  'AUTOADD_ADMIN_CLIENT_ID',
  'AUTOADD_ADMIN_CLIENT_SECRET',
  'AUTOADD_ADMIN_USERNAME',
  'AUTOADD_ADMIN_PASSWORD',
]

const ISSUER = 'https://sso.example.com/realms/master'
const TOKEN_URL = 'https://sso.example.com/realms/master/protocol/openid-connect/token'
const USERS_URL = 'https://sso.example.com/admin/realms/master/users'

const fakeResponse = (status, body, opts = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  ...opts,
})

let savedEnv = {}
let fetchStub

beforeEach(function () {
  savedEnv = {}
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
  fetchStub = vi.spyOn(globalThis, 'fetch')
})

afterEach(function () {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  fetchStub.mockRestore()
  vi.restoreAllMocks()
})

const setEnv = vars => Object.assign(process.env, vars)

const fullConfig = (overrides = {}) => {
  setEnv({
    ENABLE_OIDC_AUTOADD_INVITED: 'true',
    EXTERNAL_AUTH: 'oidc',
    OVERLEAF_OIDC_ISSUER: ISSUER,
    OVERLEAF_OIDC_CLIENT_ID: 'overleaf-client',
    OVERLEAF_OIDC_CLIENT_SECRET: 'overleaf-secret',
    AUTOADD_ADMIN_CLIENT_ID: 'admin-client',
    AUTOADD_ADMIN_CLIENT_SECRET: 'admin-secret',
  })
  // undefined in overrides DELETES the var (Object.assign would store the
  // string "undefined" in process.env and flip grant selection)
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

// The repo's vitest bootstrap (chai interop) breaks expect(...).rejects —
// assert rejections manually (same pattern as the NetworkGuard tests).
async function expectRejection(promise, pattern) {
  let err = null
  try {
    await promise
  } catch (e) {
    err = e
  }
  expect(err, 'expected the promise to reject').to.be.instanceOf(Error)
  expect(err.message).to.match(pattern)
  return err
}

const tokenCalls = () => fetchStub.mock.calls.filter(c => String(c[0]).startsWith(TOKEN_URL))
const searchCalls = () =>
  fetchStub.mock.calls.filter(c => String(c[0]).startsWith(USERS_URL) && (!c[1]?.method || c[1].method === 'GET'))
const createCalls = () =>
  fetchStub.mock.calls.filter(c => String(c[0]).startsWith(USERS_URL) && c[1]?.method === 'POST')

describe('AutoaddInvitedHandler.isEnabled', function () {
  it('is strictly the string "true"', function () {
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'true' })
    expect(AutoaddInvitedHandler.isEnabled()).to.equal(true)
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'false' })
    expect(AutoaddInvitedHandler.isEnabled()).to.equal(false)
    delete process.env.ENABLE_OIDC_AUTOADD_INVITED
    expect(AutoaddInvitedHandler.isEnabled()).to.equal(false)
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'TRUE' })
    expect(AutoaddInvitedHandler.isEnabled()).to.equal(false)
  })
})

describe('ensureIdPUsersByEmails — gating and configuration', function () {
  it('is a no-op summary when disabled and never touches the network', async function () {
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'false' })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['a@b.c'])
    expect(summary).to.deep.equal({ enabled: false, created: [], skipped: [], failed: [] })
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it('fails loudly with every problem when enabled but misconfigured', async function () {
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'true' })
    const misconfigErr = await expectRejection(
      AutoaddInvitedHandler.ensureIdPUsersByEmails(['a@b.c']),
      /misconfigured/
    )
    const msg = misconfigErr.message
    expect(msg).to.match(/EXTERNAL_AUTH must include "oidc"/)
    expect(msg).to.match(/OVERLEAF_OIDC_CLIENT_ID is not set/)
    expect(msg).to.match(/admin credentials missing/)
    expect(msg).to.match(/cannot derive the Keycloak admin URL/)
    expect(fetchStub).not.toHaveBeenCalled()
  })

  it('validates configuration even for an empty email list', async function () {
    setEnv({ ENABLE_OIDC_AUTOADD_INVITED: 'true' })
    await expectRejection(AutoaddInvitedHandler.ensureIdPUsersByEmails([]), /misconfigured/)
  })

  it('returns an enabled empty summary for an empty/invalid list when configured', async function () {
    fullConfig()
    fetchStub.mockImplementation(async url =>
      String(url).startsWith(TOKEN_URL) ? fakeResponse(200, { access_token: 't' }) : fakeResponse(200, [])
    )
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['', null, 42, undefined])
    expect(summary).to.deep.equal({ enabled: true, created: [], skipped: [], failed: [] })
    expect(fetchStub).not.toHaveBeenCalled()
  })
})

describe('AutoaddInvitedHandler._getAccessToken', function () {
  it('uses the client-credentials grant with Basic auth when admin credentials are a confidential client', async function () {
    fullConfig()
    fetchStub.mockImplementation(async (url, init) => {
      expect(String(url)).to.equal(TOKEN_URL)
      return fakeResponse(200, { access_token: 'tok' })
    })
    const token = await AutoaddInvitedHandler._getAccessToken({
      baseUrl: 'https://sso.example.com',
      realm: 'master',
    })
    expect(token).to.equal('tok')
    const init = fetchStub.mock.calls[0][1]
    expect(init.method).to.equal('POST')
    const body = init.body.toString()
    expect(body).to.match(/grant_type=client_credentials/)
    expect(body).to.match(/client_id=admin-client/)
    const expectedBasic = Buffer.from('admin-client:admin-secret').toString('base64')
    expect(init.headers.Authorization).to.equal(`Basic ${expectedBasic}`)
  })

  it('uses the password grant with admin-cli and no Basic auth for public clients', async function () {
    fullConfig({
      AUTOADD_ADMIN_CLIENT_ID: undefined,
      AUTOADD_ADMIN_CLIENT_SECRET: undefined,
      AUTOADD_ADMIN_USERNAME: 'admin',
      AUTOADD_ADMIN_PASSWORD: 'pw',
    })
    fetchStub.mockImplementation(async () => fakeResponse(200, { access_token: 'tok' }))
    await AutoaddInvitedHandler._getAccessToken({ baseUrl: 'https://sso.example.com', realm: 'master' })
    const init = fetchStub.mock.calls[0][1]
    const body = init.body.toString()
    expect(body).to.match(/grant_type=password/)
    expect(body).to.match(/client_id=admin-cli/)
    expect(body).to.match(/username=admin/)
    expect(body).to.match(/password=pw/)
    expect(init.headers.Authorization).to.be.undefined
  })

  it('throws with the status when the token endpoint fails', async function () {
    fullConfig()
    fetchStub.mockImplementation(async () => fakeResponse(401, '{"error":"invalid_client"}'))
    let caught
    try {
      await AutoaddInvitedHandler._getAccessToken({ baseUrl: 'https://sso.example.com', realm: 'master' })
    } catch (err) {
      caught = err
    }
    expect(caught).to.exist
    expect(caught.statusCode).to.equal(401)
    expect(caught.message).to.match(/Keycloak token request failed \(401\)/)
    expect(caught.message).to.match(/invalid_client/)
  })

  it('throws when the token response has no access_token', async function () {
    fullConfig()
    fetchStub.mockImplementation(async () => fakeResponse(200, { error: 'none' }))
    await expectRejection(
      AutoaddInvitedHandler._getAccessToken({ baseUrl: 'https://sso.example.com', realm: 'master' }),
      /access_token/
    )
  })
})

describe('ensureIdPUsersByEmails — user provisioning', function () {
  it('creates the user, reports it, and sends the exact-match search with the Bearer token', async function () {
    fullConfig()
    fetchStub.mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) return fakeResponse(200, { access_token: 'tok-1' })
      if (!init || !init.method || init.method === 'GET') {
        // search must carry the bearer token and exact username match
        expect(init.headers.Authorization).to.equal('Bearer tok-1')
        const params = new URL(u).searchParams
        expect(params.get('username')).to.equal('invited@example.com')
        expect(params.get('exact')).to.equal('true')
        return fakeResponse(200, [])
      }
      // create
      expect(init.method).to.equal('POST')
      expect(init.headers.Authorization).to.equal('Bearer tok-1')
      const payload = JSON.parse(init.body)
      expect(payload).to.include({ username: 'invited@example.com', email: 'invited@example.com', enabled: true })
      expect(payload.emailVerified).to.equal(false)
      expect(payload.requiredActions).to.deep.equal(['UPDATE_PASSWORD'])
      return fakeResponse(201, { id: 'kc-1' })
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['invited@example.com'])
    expect(summary).to.deep.equal({ enabled: true, created: ['invited@example.com'], skipped: [], failed: [] })
    expect(searchCalls()).to.have.length(1)
    expect(createCalls()).to.have.length(1)
  })

  it('skips users that already exist without calling create', async function () {
    fullConfig()
    fetchStub.mockImplementation(async url => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) return fakeResponse(200, { access_token: 'tok' })
      return fakeResponse(200, [{ id: 'existing' }])
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['existing@example.com'])
    expect(summary).to.deep.equal({ enabled: true, created: [], skipped: ['existing@example.com'], failed: [] })
    expect(createCalls()).to.have.length(0)
  })

  it('treats a 409 on create as skipped (concurrent creator race)', async function () {
    fullConfig()
    fetchStub.mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) return fakeResponse(200, { access_token: 'tok' })
      if (init?.method === 'POST') return fakeResponse(409, '{"error":"exists"}')
      return fakeResponse(200, [])
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['race@example.com'])
    expect(summary).to.deep.equal({ enabled: true, created: [], skipped: ['race@example.com'], failed: [] })
  })

  it('collects per-user failures without breaking the batch', async function () {
    fullConfig()
    fetchStub.mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) return fakeResponse(200, { access_token: 'tok' })
      if (init?.method === 'POST') {
        const payload = JSON.parse(init.body)
        if (payload.username === 'boom@example.com') return fakeResponse(500, 'internal error')
        return fakeResponse(201, { id: 'ok' })
      }
      return fakeResponse(200, [])
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails([
      'boom@example.com',
      'fine@example.com',
    ])
    expect(summary.created).to.deep.equal(['fine@example.com'])
    expect(summary.failed).to.have.length(1)
    expect(summary.failed[0].email).to.equal('boom@example.com')
    expect(summary.failed[0].error).to.match(/Keycloak user creation failed \(500\)/)
  })

  it('refreshes the admin token once and retries when Keycloak answers 401', async function () {
    fullConfig()
    let tokenIssued = 0
    let searchTried = 0
    fetchStub.mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) {
        tokenIssued++
        return fakeResponse(200, { access_token: `tok-${tokenIssued}` })
      }
      if (init?.method === 'POST') return fakeResponse(201, { id: 'ok' })
      searchTried++
      // first search call answers 401 (expired/revoked token), second succeeds
      return searchTried === 1 ? fakeResponse(401, 'expired') : fakeResponse(200, [])
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails(['retry@example.com'])
    expect(tokenIssued).to.equal(2)
    expect(summary).to.deep.equal({ enabled: true, created: ['retry@example.com'], skipped: [], failed: [] })
  })

  it('dedupes emails and filters invalid entries', async function () {
    fullConfig()
    fetchStub.mockImplementation(async (url, init) => {
      const u = String(url)
      if (u.startsWith(TOKEN_URL)) return fakeResponse(200, { access_token: 'tok' })
      if (init?.method === 'POST') return fakeResponse(201, { id: 'ok' })
      return fakeResponse(200, [])
    })
    const summary = await AutoaddInvitedHandler.ensureIdPUsersByEmails([
      'dup@example.com',
      'dup@example.com',
      '',
      null,
      7,
      'other@example.com',
    ])
    expect(summary.created.sort()).to.deep.equal(['dup@example.com', 'other@example.com'])
    expect(searchCalls()).to.have.length(2)
  })
})

describe('AutoaddInvitedHandler._getKeycloakAdmin', function () {
  it('derives baseUrl+realm from the issuer', function () {
    setEnv({ OVERLEAF_OIDC_ISSUER: ISSUER })
    delete process.env.OVERLEAF_OIDC_AUTHORIZATION_URL
    expect(AutoaddInvitedHandler._getKeycloakAdmin()).to.deep.equal({
      baseUrl: 'https://sso.example.com',
      realm: 'master',
    })
  })

  it('falls back to the authorization URL', function () {
    delete process.env.OVERLEAF_OIDC_ISSUER
    setEnv({
      OVERLEAF_OIDC_AUTHORIZATION_URL:
        'https://sso.example.com/realms/master/protocol/openid-connect/auth',
    })
    expect(AutoaddInvitedHandler._getKeycloakAdmin()).to.deep.equal({
      baseUrl: 'https://sso.example.com',
      realm: 'master',
    })
  })

  it('returns null for an unparseable issuer', function () {
    setEnv({ OVERLEAF_OIDC_ISSUER: 'not-a-keycloak-url' })
    delete process.env.OVERLEAF_OIDC_AUTHORIZATION_URL
    expect(AutoaddInvitedHandler._getKeycloakAdmin()).to.equal(null)
  })
})
