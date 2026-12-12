// A stand-in for the Keycloak-style identity provider that
// AutoaddInvitedHandler talks to when ENABLE_OIDC_AUTOADD_INVITED=true: the
// realm token endpoint (client-credentials / password grants), the admin
// users search (GET ?username=…&exact=true) and creation (POST), with
// injectable failure modes (conflict 409, one-shot 401). Port 443 serves the
// impersonated host over TLS (cert from bin/prepare's make-tls; the suite
// trusts the CA via NODE_EXTRA_CA_CERTS); port 8080 is the plain-HTTP control
// API the tests use (reset / recorded / configure). Everything in memory.
import { HttpError, listen, send } from './lib/mock-server.mjs'

const REALM = 'master'
let state

function reset() {
  state = {
    tokens: [], // {grant_type, client_id, username}
    searches: [], // {username, exact}
    creates: [], // {payload}
    users: new Map(), // username -> record
    seed: [], // usernames that "already exist" at the IdP
    conflictMode: false, // every create answers 409
    failFirst401: 0, // the next N admin calls answer 401
  }
}
reset()

function requireBearer(req) {
  if (!/^Bearer \S+/.test(req.headers.authorization || '')) {
    throw new HttpError(401, 'unauthorized')
  }
}

function maybeInjected401() {
  if (state.failFirst401 > 0) {
    state.failFirst401 -= 1
    throw new HttpError(401, 'token expired (injected)')
  }
}

const routes = [
  [
    'GET',
    /^\/\.well-known\/openid-configuration$/,
    ({ res }) => {
      const issuer = `https://keycloak-mock/realms/${REALM}`
      send(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/protocol/openid-connect/auth`,
        token_endpoint: `${issuer}/protocol/openid-connect/token`,
        userinfo_endpoint: `${issuer}/protocol/openid-connect/userinfo`,
        response_types_supported: ['code'],
        grant_types_supported: [
          'authorization_code',
          'client_credentials',
          'password',
          'refresh_token',
        ],
      })
    },
  ],
  [
    'POST',
    /^\/realms\/[^/]+\/protocol\/openid-connect\/token$/,
    ({ body, res }) => {
      state.tokens.push({
        grant_type: body.grant_type,
        client_id: body.client_id,
        username: body.username,
      })
      send(res, 200, {
        access_token: 'keycloak-mock-token',
        token_type: 'Bearer',
        expires_in: 3600,
        refresh_token: 'keycloak-mock-refresh',
        scope: 'profile email',
      })
    },
  ],
  [
    'GET',
    /^\/admin\/realms\/[^/]+\/users$/,
    ({ req, url, res }) => {
      requireBearer(req)
      maybeInjected401()
      const username = url.searchParams.get('username') || ''
      state.searches.push({
        username,
        exact: url.searchParams.get('exact'),
      })
      const exists =
        state.seed.includes(username) || state.users.has(username)
      send(
        res,
        200,
        exists ? [{ id: 'id-seed-1', username, enabled: true }] : []
      )
    },
  ],
  [
    'POST',
    /^\/admin\/realms\/[^/]+\/users$/,
    ({ req, body, res }) => {
      requireBearer(req)
      maybeInjected401()
      state.creates.push({ payload: body })
      const username = body.username
      if (
        state.conflictMode ||
        state.users.has(username) ||
        state.seed.includes(username)
      ) {
        throw new HttpError(409, 'User exists with same username')
      }
      state.users.set(username, { id: `id-${state.users.size + 1}`, ...body })
      send(res, 201, { ...state.users.get(username) })
    },
  ],
]

const control = [
  [
    'POST',
    /^\/_mock\/reset$/,
    ({ res }) => {
      reset()
      send(res, 204)
    },
  ],
  [
    'GET',
    /^\/_mock\/recorded$/,
    ({ res }) => {
      send(res, 200, {
        tokens: state.tokens,
        searches: state.searches,
        creates: state.creates,
        users: [...state.users.keys()],
        seed: state.seed,
        conflictMode: state.conflictMode,
      })
    },
  ],
  [
    'POST',
    /^\/_mock\/configure$/,
    ({ body, res }) => {
      if (Array.isArray(body.seedUsers)) state.seed = body.seedUsers
      if (typeof body.conflictMode === 'boolean')
        state.conflictMode = body.conflictMode
      if (Number.isFinite(body.failFirst401))
        state.failFirst401 = body.failFirst401
      send(res, 204)
    },
  ],
]

listen({ name: 'keycloak-mock', routes, control })
