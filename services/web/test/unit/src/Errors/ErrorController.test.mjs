import accepts from 'accepts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MockRequest from '../helpers/MockRequest.mjs'
import MockResponse from '../helpers/MockResponse.mjs'

const controllerPath = '../../../../app/src/Features/Errors/ErrorController.mjs'

describe('ErrorController', function () {
  beforeEach(async function (ctx) {
    ctx.req = new MockRequest(vi)
    ctx.res = new MockResponse(vi)
    ctx.next = vi.fn()
    ctx.req.accepts = function (...args) {
      return accepts(this).type(...args)
    }
    ctx.handleValidationError = vi.fn()

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager.mjs',
      () => ({
        default: { getSessionUser: vi.fn(() => null) },
      })
    )
    vi.doMock(
      '../../../../app/src/Features/SamlLog/SamlLogHandler.mjs',
      () => ({
        default: { promises: { log: vi.fn() } },
      })
    )
    vi.doMock(
      '../../../../app/src/Features/Errors/HttpErrorHandler.mjs',
      () => ({ default: { badRequest: vi.fn() } })
    )
    vi.doMock('@overleaf/validation-tools', async importOriginal => {
      const actual = await importOriginal()
      return {
        ...actual,
        handleValidationError: ctx.handleValidationError,
      }
    })

    ctx.ErrorController = (await import(controllerPath)).default
    ctx.Errors = (
      await import('../../../../app/src/Features/Errors/Errors.js')
    ).default
    ctx.InvalidParamsError = (
      await import('@overleaf/validation-tools')
    ).InvalidParamsError
  })

  async function dispatch(ctx, error, api = false) {
    if (api) {
      ctx.ErrorController.handleApiError(error, ctx.req, ctx.res, ctx.next)
    } else {
      ctx.ErrorController.handleError(error, ctx.req, ctx.res, ctx.next)
    }
    await new Promise(resolve => setImmediate(resolve))
  }

  it('renders a 404 for invalid params when HTML is preferred', async function (ctx) {
    ctx.req.headers.accept = 'text/html'

    await dispatch(ctx, new ctx.InvalidParamsError(new Error('bad params')))

    expect(ctx.res.statusCode).to.equal(404)
    expect(ctx.res.renderedTemplate).to.equal('general/404')
    expect(ctx.handleValidationError).not.toHaveBeenCalled()
  })

  it('delegates invalid params to the validation handler for JSON clients', async function (ctx) {
    ctx.req.headers.accept = 'application/json'
    const error = new ctx.InvalidParamsError(new Error('bad params'))

    await dispatch(ctx, error)

    expect(ctx.handleValidationError).toHaveBeenCalledWith(
      error,
      ctx.req,
      ctx.res,
      ctx.next
    )
    expect(ctx.res.rendered).to.equal(false)
  })

  it('returns 409 for a file tree owned by history in the page handler', async function (ctx) {
    const error = new ctx.Errors.FileTreeIsInHistoryError('history owns tree')
    await dispatch(ctx, error)

    expect(ctx.res.statusCode).to.equal(409)
    expect(ctx.res.body).to.equal('history owns tree')
  })

  it('returns 409 for a file tree owned by history in the API handler', async function (ctx) {
    await dispatch(
      ctx,
      new ctx.Errors.FileTreeIsInHistoryError('history owns tree'),
      true
    )

    expect(ctx.res.statusCode).to.equal(409)
  })
})
