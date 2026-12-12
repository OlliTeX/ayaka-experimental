import { login } from '../../../helpers/login'
import { ADMIN_EMAIL, ensureAdminExists } from '../../../helpers/users'
import { createProject, projectName } from '../../../helpers/project'
import { postWithCsrf } from '../../../helpers/request'

// User flow for OIDC autoadd-invited (ENABLE_OIDC_AUTOADD_INVITED): when an
// admin invites an email address, CollaboratorsInviteHandler fires
// AutoaddInvitedHandler, which (gated on the env + EXTERNAL_AUTH=oidc) fetches
// a Keycloak-style admin token from the IdP, searches for the user and creates
// it if missing. The IdP is services/keycloak-mock; the tests watch its
// control API. Gating-strictness and the grant variants are unit-covered in
// services/web/test/unit/src/Collaborators/AutoaddInvitedHandler.test.mjs.

const MOCK = 'http://keycloak-mock:8080'

const resetMock = () => cy.request('POST', `${MOCK}/_mock/reset`)
const configureMock = (body: object) =>
  cy.request('POST', `${MOCK}/_mock/configure`, body)
const recorded = () =>
  cy
    .request('GET', `${MOCK}/_mock/recorded`)
    .then(r => r.body as {
      tokens: { grant_type?: string; client_id?: string; username?: string }[]
      searches: { username: string; exact: string | null }[]
      creates: { payload: Record<string, unknown> }[]
      users: string[]
    })

// Poll the mock until `cond` holds (the handler is fire-and-forget).
function pollRecorded(cond: (r: ReturnType<typeof recorded> extends Cypress.Chainable<infer T> ? T : never) => boolean, what: string) {
  const deadline = Date.now() + 20000
  const attempt = (): Cypress.Chainable<any> =>
    recorded().then(r => {
      if (cond(r)) return r
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
      cy.wait(250)
      return attempt()
    })
  return attempt()
}

function inviteNewUser(email: string) {
  login(ADMIN_EMAIL)
  return createProject(projectName('Autoadd')).then(projectId =>
    postWithCsrf(`/project/${projectId}/invite`, { email, privileges: 'readAndWrite' }).then(res => {
      expect(
        res.status,
        `invite POST failed: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`
      ).to.be.oneOf([200, 201, 202])
    })
  )
}

before(function () {
  ensureAdminExists()
})

beforeEach(() => {
  resetMock()
})

describe('OIDC autoadd-invited user flow', () => {
  it('creates the IdP account for a newly invited email', () => {
    const email = 'autoadd-new-e2e@example.com'
    inviteNewUser(email).then(() =>
      pollRecorded(
        r => r.creates.length === 1,
        'the IdP user creation'
      ).then(r => {
        // the handler searched for the exact username first…
        expect(r.searches.map(s => s.username)).to.include(email)
        // …and created it with the Keycloak user shape
        const created = r.creates[0].payload
        expect(created.username).to.equal(email)
        expect(created.enabled).to.equal(true)
        expect(created.emailVerified).to.equal(false)
        expect(created.email).to.equal(email)
        // the admin token came from the client-credentials grant
        expect(r.tokens.some(t => t.grant_type === 'client_credentials')).to.equal(true)
      })
    )
  })

  it('skips creation when the IdP user already exists', () => {
    const email = 'autoadd-existing-e2e@example.com'
    configureMock({ seedUsers: [email] }).then(() =>
      inviteNewUser(email).then(() =>
        pollRecorded(
          r => r.searches.some(s => s.username === email),
          'the IdP user search'
        ).then(() => {
          cy.wait(1500) // give the handler time to (not) create
          return recorded()
        }).then(r => {
          expect(r.creates.length).to.equal(0)
        })
      )
    )
  })

  it('treats a 409 conflict as a skip and stays healthy', () => {
    const email = 'autoadd-conflict-e2e@example.com'
    configureMock({ conflictMode: true }).then(() =>
      inviteNewUser(email).then(() =>
        pollRecorded(
          r => r.creates.length === 1,
          'the conflicting creation attempt'
        ).then(() => {
          // the invite itself still exists in Overleaf
          cy.request('/project') // session alive
        })
      )
    )
  })

  it('retries once with a fresh token after a 401', () => {
    const email = 'autoadd-401-e2e@example.com'
    configureMock({ failFirst401: 1 }).then(() =>
      inviteNewUser(email).then(() =>
        pollRecorded(
          r => r.creates.length === 1 && r.tokens.length >= 2,
          'the retried creation'
        ).then(r => {
          expect(r.tokens.length >= 2).to.be.true
          expect(r.creates.length).to.equal(1)
        })
      )
    )
  })
})
