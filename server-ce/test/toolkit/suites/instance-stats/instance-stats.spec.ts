import { login } from '../../../helpers/login'
import { ADMIN_EMAIL, ensureAdminExists, ensureUserExists } from '../../../helpers/users'

// Admin instance statistics (module behind INSTANCE_STATS_ENABLED).
// The page is a classic render with client-side charts; the JSON endpoints
// are the stable surface:
//   GET /admin/instance-stats                 (admin only)
//   GET /admin/instance-stats/api/current     (admin only)
//   GET /admin/instance-stats/api/series      (admin only)
describe('instance stats', function () {
  const USER = 'stats-viewer@example.com'

  before(function () {
    ensureAdminExists()
    ensureUserExists(USER)
  })

  it('serves the admin page and the current-values API to a site admin', function () {
    login(ADMIN_EMAIL)
    cy.visit('/admin/instance-stats')
    cy.title().should('contain', 'Instance Statistics')

    cy.request('GET', '/admin/instance-stats/api/current').then(res => {
      expect(res.status).to.equal(200)
    })
  })

  it('hides the admin menu entry from non-admins and denies the page', function () {
    login(USER)

    cy.log('The admin menu is not offered')
    cy.visit('/project')
    cy.findByRole('button', { name: /Admin/ }).should('not.exist')

    cy.log('The page and the API refuse a non-admin')
    cy.request({ method: 'GET', url: '/admin/instance-stats', followRedirect: false }).then(
      res => {
        // 403, a 401 challenge, or a redirect to login — never the page
        expect([302, 401, 403]).to.include(res.status)
      }
    )
    cy.request({
      method: 'GET',
      url: '/admin/instance-stats/api/current',
      followRedirect: false,
    }).then(res => {
      expect([302, 401, 403]).to.include(res.status)
    })
  })
})
