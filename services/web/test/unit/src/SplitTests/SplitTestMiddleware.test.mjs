import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import MockResponse from '../helpers/MockResponse.mjs'
import MockRequest from '../helpers/MockRequest.mjs'

const modulePath = '../../../../app/src/Features/SplitTests/SplitTestMiddleware'

describe('SplitTestMiddleware', function () {
  beforeEach(async function (ctx) {
    vi.doMock(
      '../../../../app/src/Features/SplitTests/SplitTestHandler.mjs',
      () => ({
        default: (ctx.SplitTestHandler = {
          promises: {
            getAssignment: sinon.stub().resolves({ variant: 'default' }),
          },
        }),
      })
    )

    ctx.SplitTestMiddleware = (await import(modulePath)).default

    ctx.req = new MockRequest(vi)
    ctx.res = new MockResponse(vi)
    ctx.next = sinon.stub()
  })

  describe('ensureSplitTestEnabledForUser', function () {
    it('calls next when the user is in the enabled variant', async function (ctx) {
      ctx.SplitTestHandler.promises.getAssignment
        .withArgs(ctx.req, ctx.res, 'some-test')
        .resolves({ variant: 'enabled' })

      const middleware =
        ctx.SplitTestMiddleware.ensureSplitTestEnabledForUser('some-test')
      await middleware(ctx.req, ctx.res, ctx.next)

      sinon.assert.calledOnce(ctx.next)
      expect(ctx.next.firstCall.args[0]).to.be.undefined
    })

    it('forbids the request when the user is in another variant', async function (ctx) {
      ctx.SplitTestHandler.promises.getAssignment
        .withArgs(ctx.req, ctx.res, 'some-test')
        .resolves({ variant: 'default' })

      const middleware =
        ctx.SplitTestMiddleware.ensureSplitTestEnabledForUser('some-test')
      await middleware(ctx.req, ctx.res, ctx.next)

      sinon.assert.calledOnce(ctx.next)
      const error = ctx.next.firstCall.args[0]
      // not instanceOf: the middleware and this test resolve Errors.js through
      // different module registries under vi.doMock
      expect(error.name).to.equal('ForbiddenError')
      expect(error.message).to.equal('missing split test access')
      expect(error.info).to.deep.equal({
        splitTestName: 'some-test',
        variant: 'default',
        enabledVariant: 'enabled',
      })
    })

    it('honours a custom enabled variant', async function (ctx) {
      ctx.SplitTestHandler.promises.getAssignment
        .withArgs(ctx.req, ctx.res, 'some-test')
        .resolves({ variant: 'active' })

      const middleware = ctx.SplitTestMiddleware.ensureSplitTestEnabledForUser(
        'some-test',
        'active'
      )
      await middleware(ctx.req, ctx.res, ctx.next)

      sinon.assert.calledOnce(ctx.next)
      expect(ctx.next.firstCall.args[0]).to.be.undefined
    })

    it("applies the referring page's overrides when asked", async function (ctx) {
      ctx.SplitTestHandler.promises.getAssignment
        .withArgs(ctx.req, ctx.res, 'some-test', { includeReferer: true })
        .resolves({ variant: 'enabled' })

      const middleware = ctx.SplitTestMiddleware.ensureSplitTestEnabledForUser(
        'some-test',
        'enabled',
        { includeReferer: true }
      )
      await middleware(ctx.req, ctx.res, ctx.next)

      sinon.assert.calledOnce(ctx.next)
      expect(ctx.next.firstCall.args[0]).to.be.undefined
    })
  })
})
