import { expect, describe, beforeEach, it } from 'vitest'

const modulePath = '../../../app/js/HttpController'

describe('HttpController', function () {
  beforeEach(async function (ctx) {
    ctx.HttpController = (await import(modulePath)).default
  })

  describe('_getConnectedClientView', function () {
    it('should describe a client still waiting for its session', function (ctx) {
      // Listed by socket.io before the session lookup has given it a context.
      const client = { id: 'client-1', manager: { roomClients: {} } }

      expect(ctx.HttpController._getConnectedClientView(client)).to.deep.equal({
        client_id: 'client-1',
        project_id: undefined,
        user_id: undefined,
        first_name: undefined,
        last_name: undefined,
        email: undefined,
        connected_time: undefined,
        rooms: [],
      })
    })
  })
})
