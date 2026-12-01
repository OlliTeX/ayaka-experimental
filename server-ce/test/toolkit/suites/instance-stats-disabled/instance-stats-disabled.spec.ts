import { login } from '../../../helpers/login'
import { ADMIN_EMAIL, ensureAdminExists } from '../../../helpers/users'

// With INSTANCE_STATS_ENABLED=false the module registers no routes at all.
describe('instance stats (disabled)', function () {
  before(function () {
    ensureAdminExists()
  })

  it('does not serve the page or the API', function () {
    login(ADMIN_EMAIL)

    cy.request({
      method: 'GET',
      url: '/admin/instance-stats',
      followRedirect: false,
      failOnStatusCode: false,
    }).then(res => {
      expect(res.status).to.equal(404)
    })
    cy.request({
      method: 'GET',
      url: '/admin/instance-stats/api/current',
      followRedirect: false,
      failOnStatusCode: false,
    }).then(res => {
      expect(res.status).to.equal(404)
    })

    cy.log('The admin menu has no statistics entry')
    cy.visit('/admin')
    cy.contains('Instance Statistics', { matchCase: false }).should('not.exist')
  })
})
