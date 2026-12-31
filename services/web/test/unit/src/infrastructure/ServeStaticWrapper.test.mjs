import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Path from 'node:path'
import sinon from 'sinon'
import MockResponse from '../helpers/MockResponse.mjs'
import MockRequest from '../helpers/MockRequest.mjs'

const modulePath = Path.join(
  import.meta.dirname,
  '../../../../app/src/infrastructure/ServeStaticWrapper'
)

describe('ServeStaticWrapperTests', function () {
  let error = null

  beforeEach(async function (ctx) {
    ctx.req = new MockRequest(vi)
    ctx.res = new MockResponse(vi)
    ctx.express = {
      static: () => (req, res, next) => {
        if (error) {
          next(error)
        } else {
          next()
        }
      },
    }

    vi.doMock('express', () => ({
      default: ctx.express,
    }))

    ctx.serveStaticWrapper = (await import(modulePath)).default
  })

  afterEach(() => {
    error = null
  })

  it('Premature close error thrown', async function (ctx) {
    error = new Error()
    error.code = 'ERR_STREAM_PREMATURE_CLOSE'
    const middleware = ctx.serveStaticWrapper('test_folder', {})
    const next = sinon.stub()
    middleware(ctx.req, ctx.res, next)
    expect(next.called).to.be.false
  })

  it('No error thrown', async function (ctx) {
    const middleware = ctx.serveStaticWrapper('test_folder', {})
    const next = sinon.stub()
    middleware(ctx.req, ctx.res, next)
    expect(next).to.be.calledWith()
  })

  it('Other error thrown', async function (ctx) {
    error = new Error()
    const middleware = ctx.serveStaticWrapper('test_folder', {})
    const next = sinon.stub()
    middleware(ctx.req, ctx.res, next)
    expect(next).to.be.calledWith(error)
  })

  describe('client errors from send', function () {
    beforeEach(function (ctx) {
      ctx.res.setHeader = vi.fn()
    })

    it('responds with 412 for a failed precondition', async function (ctx) {
      error = new Error('Precondition Failed')
      error.status = 412
      error.statusCode = 412
      const middleware = ctx.serveStaticWrapper('test_folder', {})
      const next = sinon.stub()
      middleware(ctx.req, ctx.res, next)
      expect(next.called).to.be.false
      expect(ctx.res.status).toHaveBeenCalledWith(412)
      expect(ctx.req.logger.setLevel).toHaveBeenCalledWith('debug')
    })

    it('responds with 416 and forwards the Content-Range header', async function (ctx) {
      error = new Error('Range Not Satisfiable')
      error.status = 416
      error.headers = { 'Content-Range': 'bytes */1234' }
      const middleware = ctx.serveStaticWrapper('test_folder', {})
      const next = sinon.stub()
      middleware(ctx.req, ctx.res, next)
      expect(next.called).to.be.false
      expect(ctx.res.status).toHaveBeenCalledWith(416)
      expect(ctx.res.setHeader).toHaveBeenCalledWith(
        'Content-Range',
        'bytes */1234'
      )
    })

    it('passes 5xx errors on to the error handler', async function (ctx) {
      error = new Error('Internal')
      error.status = 500
      const middleware = ctx.serveStaticWrapper('test_folder', {})
      const next = sinon.stub()
      middleware(ctx.req, ctx.res, next)
      expect(next).to.be.calledWith(error)
    })
  })
})
