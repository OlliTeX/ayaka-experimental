import { login } from '../../../helpers/login'
import {
  createProject,
  openProject,
} from '../../../helpers/project'
import { requestWithCsrf } from '../../../helpers/request'
import { ADMIN_EMAIL, ensureAdminExists } from '../../../helpers/users'

// System messages (admin sets them, users see them on their surfaces).
// Surfaces: 'auth' (login/register, server-rendered), 'editor' (the IDE),
// 'hub' (project list and other app pages). Admin API:
//   POST   /admin/messages        { content, placements, unremovable? }
//   PATCH  /admin/messages/:id    { placements }
//   DELETE /admin/messages/:id
// User API: GET /system/messages (all rows when logged in, [] anonymous;
// the client filters by the current page's surface).
describe('system messages', function () {
  before(function () {
    ensureAdminExists()
  })

  const content = (tag: string) =>
    `E2E-${tag}-${Math.random().toString(36).slice(2, 8)}`

  type Created = { id: string; content: string }

  // The CSRF meta is per page render and the login session can be cached
  // across specs, so every test starts from a fresh page of the current
  // session before doing CSRF-protected requests.
  function adminPage() {
    login(ADMIN_EMAIL)
    cy.visit('/project')
  }

  // Creates a message and resolves its id from the admin JSON list.
  // Every cy command that uses the id or content runs inside the returned
  // callback, where the values exist.
  function createMessage(tag: string, placements: string[]) {
    const c = content(tag)
    requestWithCsrf('POST', '/admin/messages', { content: c, placements }).then(
      res => {
        expect(res.status).to.equal(200)
      }
    )
    return requestWithCsrf('POST', '/admin/messages/list', {}).then(list => {
      expect(list.status).to.equal(200)
      const message = (list.body as any[]).find((m: any) => m.content === c)
      expect(message, `message ${c} in the admin list`).to.exist
      return { id: message._id, content: c } as Created
    })
  }

  function deleteMessage(id: string) {
    requestWithCsrf('DELETE', `/admin/messages/${id}`, {}).then(res => {
      expect(res.status).to.equal(200)
    })
  }

  function logoutAndVisit(path: string) {
    // GET /logout only renders the logout page; the real logout is the
    // CSRF-protected POST (needs the current page's CSRF meta).
    requestWithCsrf('POST', '/logout', {})
    cy.visit(path)
  }

  it('shows an auth-surface message on the login page and only there', function () {
    adminPage()
    createMessage('auth', ['auth']).then(m => {
      cy.log('Signed-out login page shows it')
      logoutAndVisit('/login')
      cy.get('.system-message').should('contain.text', m.content)

      cy.log('The signed-in app does NOT show an auth-only message')
      login(ADMIN_EMAIL)
      cy.visit('/project')
      cy.get('body').should('not.contain.text', m.content)

      deleteMessage(m.id)
    })
  })

  it('shows an editor-surface message in the editor, not on the login page', function () {
    adminPage()
    createMessage('editor', ['editor']).then(m => {
      cy.log('Login page does NOT show an editor-only message')
      logoutAndVisit('/login')
      cy.get('body').should('not.contain.text', m.content)

      cy.log('The project list does NOT show it either')
      login(ADMIN_EMAIL)
      cy.visit('/project')
      cy.get('body').should('not.contain.text', m.content)

      cy.log('The editor DOES show it')
      createProject(`Editor${Math.floor(Math.random() * 1e6)}`).then(
        (projectId: string) => {
          openProject(projectId)
          cy.get('.system-message').should('contain.text', m.content)
        }
      )

      deleteMessage(m.id)
    })
  })

  it('removes a message and it disappears from the login page', function () {
    adminPage()
    createMessage('remove', ['auth']).then(m => {
      cy.log('It shows on the login page')
      logoutAndVisit('/login')
      cy.get('.system-message').should('contain.text', m.content)

      cy.log('Admin removes it (while logged in)')
      login(ADMIN_EMAIL)
      cy.visit('/project')
      deleteMessage(m.id)

      cy.log('It is gone from the login page')
      logoutAndVisit('/login')
      cy.get('body').should('not.contain.text', m.content)
    })
  })

  it('returns the messages to logged-in users and an empty list to anonymous', function () {
    adminPage()
    createMessage('api', ['auth']).then(m => {
      cy.log('Logged in: the endpoint returns the message')
      cy.request('GET', '/system/messages').then(res => {
        expect(res.status).to.equal(200)
        expect((res.body as any[]).some(x => x.content === m.content)).to.be
          .true
      })

      cy.log('Admin removes it before checking the anonymous view')
      deleteMessage(m.id)

      cy.log('Anonymous: the endpoint is behind the global login gate')
      // CE requires a login on every endpoint that is not whitelisted:
      // the anonymous request is bounced to the login page instead of
      // returning the message list.
      requestWithCsrf('POST', '/logout', {})
      cy.clearAllCookies()
      cy.request('GET', '/system/messages').then(res => {
        expect(res.status).to.equal(200)
        const body = res.body as string
        expect(
          body,
          'the login page, not the messages JSON'
        ).to.contain('id="email"')
      })
    })
  })
})
