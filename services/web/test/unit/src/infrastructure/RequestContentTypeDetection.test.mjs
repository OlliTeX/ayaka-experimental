import accepts from 'accepts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MockRequest from '../helpers/MockRequest.mjs'
const MODULE_PATH =
  '../../../../app/src/infrastructure/RequestContentTypeDetection.mjs'

describe('RequestContentTypeDetection', function () {
  beforeEach(async function (ctx) {
    ctx.RequestContentTypeDetection = await import(MODULE_PATH)
    ctx.req = new MockRequest(vi)
    ctx.req.accepts = function (...args) {
      return accepts(this).type(...args)
    }
  })

  describe('isJson=true', function () {
    function expectJson(type) {
      it(type, function (ctx) {
        ctx.req.headers.accept = type
        expect(ctx.RequestContentTypeDetection.acceptsJson(ctx.req)).to.equal(
          true
        )
      })
    }

    expectJson('application/json')
    expectJson('application/json, text/plain, */*')
    expectJson('application/json, text/html, */*')
  })

  describe('isJson=false', function () {
    function expectNonJson(type) {
      it(type, function (ctx) {
        ctx.req.headers.accept = type
        expect(ctx.RequestContentTypeDetection.acceptsJson(ctx.req)).to.equal(
          false
        )
      })
    }

    expectNonJson('*/*')
    expectNonJson('text/html')
    expectNonJson('text/html, application/json')
    expectNonJson('image/png')
  })

  describe('expectsHtml=true', function () {
    function expectHtml(type) {
      it(type, function (ctx) {
        ctx.req.headers.accept = type
        expect(ctx.RequestContentTypeDetection.expectsHtml(ctx.req)).to.equal(
          true
        )
      })
    }

    expectHtml('text/html')
    expectHtml('text/html, application/json')
    expectHtml(
      'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    )
  })

  describe('expectsHtml=false', function () {
    function expectNonHtml(type) {
      it(String(type), function (ctx) {
        ctx.req.headers.accept = type
        expect(ctx.RequestContentTypeDetection.expectsHtml(ctx.req)).to.equal(
          false
        )
      })
    }

    expectNonHtml(undefined)
    expectNonHtml('*/*')
    expectNonHtml('application/json')
    expectNonHtml('application/json, text/html, */*')
    expectNonHtml('image/png')
  })
})
