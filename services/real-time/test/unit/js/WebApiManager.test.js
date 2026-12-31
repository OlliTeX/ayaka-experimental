import { vi, describe, beforeEach, it, expect } from 'vitest'
import sinon from 'sinon'
import { RequestFailedError } from '@overleaf/fetch-utils'

const modulePath = '../../../app/js/WebApiManager.js'

describe('WebApiManager', function () {
  beforeEach(async function (ctx) {
    ctx.project_id = 'project-id-123'
    ctx.user_id = 'user-id-123'
    ctx.user = { _id: ctx.user_id }
    ctx.callback = sinon.stub()

    ctx.fetchUtils = {
      fetchJson: sinon.stub(),
      fetchNothing: sinon.stub().resolves(),
      RequestFailedError,
    }

    vi.doMock('@overleaf/fetch-utils', () => ctx.fetchUtils)

    vi.doMock('@overleaf/settings', () => ({
      default: (ctx.settings = {
        apis: {
          web: {
            url: 'http://web.example.com',
            user: 'username',
            pass: 'password',
          },
        },
      }),
    }))

    ctx.WebApiManager = (await import(modulePath)).default
  })

  describe('waitForCompile', function () {
    const buildId = '18fbe9e7564-30dcb2f71250c690'

    function waitForCompile(ctx, stateVersion = 0, signal = new AbortController().signal) {
      return ctx.WebApiManager.promises.waitForCompile(
        ctx.project_id,
        ctx.user_id,
        '192.0.2.1',
        buildId,
        'standard',
        'n2d',
        'clsi-1',
        stateVersion,
        signal
      )
    }

    it('returns immediately when the build has changed', async function (ctx) {
      const pending = { status: 'pending', stateVersion: 1, outputFiles: [] }
      ctx.fetchUtils.fetchJson.resolves(pending)

      expect(await waitForCompile(ctx, 0)).to.equal(pending)
      expect(ctx.fetchUtils.fetchJson).to.have.been.calledOnce
    })

    it('waits through an unchanged pending answer', async function (ctx) {
      ctx.fetchUtils.fetchJson
        .onFirstCall()
        .resolves({ status: 'pending', stateVersion: 0, outputFiles: [] })
        .onSecondCall()
        .resolves({ status: 'success', outputFiles: [] })

      expect((await waitForCompile(ctx, 0)).status).to.equal('success')
      expect(ctx.fetchUtils.fetchJson).to.have.been.calledTwice
    })

    it('stops waiting when the client disconnects', async function (ctx) {
      const controller = new AbortController()
      ctx.fetchUtils.fetchJson.callsFake(
        (url, { signal }) =>
          new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason))
          })
      )

      const waiting = waitForCompile(ctx, 0, controller.signal)
      controller.abort()

      expect((await waiting).status).to.equal('pending')
      expect(ctx.fetchUtils.fetchJson).to.have.been.calledOnce
    })

    it('gives up after five consecutive server failures', async function (ctx) {
      const sleep = sinon.stub().resolves()
      vi.doMock('node:timers/promises', () => ({ setTimeout: sleep }))
      vi.resetModules()
      ctx.WebApiManager = (await import(modulePath)).default
      ctx.fetchUtils.fetchJson.rejects(
        new RequestFailedError(
          `/internal/project/x/build/y/wait-for-compile`,
          { method: 'POST' },
          { status: 502 }
        )
      )

      expect((await waitForCompile(ctx)).status).to.equal('pending')
      expect(ctx.fetchUtils.fetchJson).to.have.callCount(5)
      expect(sleep.getCalls().map(call => call.args[0])).to.deep.equal([
        1000, 2000, 3000, 4000,
      ])
    })

    it('leaves the wait to the client when web rejects it', async function (ctx) {
      ctx.fetchUtils.fetchJson.rejects(
        new RequestFailedError(
          `/internal/project/x/build/y/wait-for-compile`,
          { method: 'POST' },
          { status: 400 }
        )
      )

      expect((await waitForCompile(ctx)).status).to.equal('pending')
      expect(ctx.fetchUtils.fetchJson).to.have.been.calledOnce
    })
  })

  describe('joinProject', function () {
    describe('successfully', function () {
      beforeEach(function (ctx) {
        ctx.response = {
          project: { name: 'Test project' },
          privilegeLevel: 'owner',
          isRestrictedUser: true,
          isTokenMember: true,
          isInvitedMember: true,
          isLinkSharingMember: true,
        }
        ctx.fetchUtils.fetchJson.resolves(ctx.response)
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user, ctx.callback)
      })

      it('should send a request to web to join the project', function (ctx) {
        ctx.fetchUtils.fetchJson.should.have.been.calledWith(
          new URL(`/project/${ctx.project_id}/join`, ctx.settings.apis.web.url),
          {
            method: 'POST',
            basicAuth: {
              user: ctx.settings.apis.web.user,
              password: ctx.settings.apis.web.pass,
            },
            json: {
              userId: ctx.user_id,
              anonymousAccessToken: undefined,
            },
          }
        )
      })

      it('should return the project, privilegeLevel, and restricted flag', function (ctx) {
        ctx.callback
          .calledWith(null, ctx.response.project, ctx.response.privilegeLevel, {
            isRestrictedUser: ctx.response.isRestrictedUser,
            isTokenMember: ctx.response.isTokenMember,
            isInvitedMember: ctx.response.isInvitedMember,
            isLinkSharingMember: ctx.response.isLinkSharingMember,
          })
          .should.equal(true)
      })
    })

    describe('with anon user', function () {
      beforeEach(function (ctx) {
        ctx.user_id = 'anonymous-user'
        ctx.token = 'a-ro-token'
        ctx.user = {
          _id: ctx.user_id,
          anonymousAccessToken: ctx.token,
        }
        ctx.response = {
          project: { name: 'Test project' },
          privilegeLevel: 'readOnly',
          isRestrictedUser: true,
          isTokenMember: false,
          isInvitedMember: false,
        }
        ctx.fetchUtils.fetchJson.resolves(ctx.response)
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user, ctx.callback)
      })

      it('should send a request to web to join the project', function (ctx) {
        ctx.fetchUtils.fetchJson.should.have.been.calledWith(
          new URL(`/project/${ctx.project_id}/join`, ctx.settings.apis.web.url),
          {
            method: 'POST',
            basicAuth: {
              user: ctx.settings.apis.web.user,
              password: ctx.settings.apis.web.pass,
            },
            json: {
              userId: ctx.user_id,
              anonymousAccessToken: ctx.token,
            },
          }
        )
      })

      it('should return the project, privilegeLevel, and restricted flag', function (ctx) {
        ctx.callback.should.have.been.calledWith(
          null,
          ctx.response.project,
          ctx.response.privilegeLevel,
          {
            isRestrictedUser: ctx.response.isRestrictedUser,
            isTokenMember: ctx.response.isTokenMember,
            isInvitedMember: ctx.response.isInvitedMember,
            isLinkSharingMember: ctx.response.isLinkSharingMember,
          }
        )
      })
    })

    describe('when web replies with a 403', function () {
      beforeEach(function (ctx) {
        ctx.fetchUtils.fetchJson.rejects(
          new RequestFailedError(
            `/project/${ctx.project_id}/join`,
            { method: 'POST' },
            { status: 403 }
          )
        )
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user_id, ctx.callback)
      })

      it('should call the callback with an error', function (ctx) {
        ctx.callback
          .calledWith(
            sinon.match({
              message: 'not authorized',
            })
          )
          .should.equal(true)
      })
    })

    describe('when web replies with a 404', function () {
      beforeEach(function (ctx) {
        ctx.fetchUtils.fetchJson.rejects(
          new RequestFailedError(
            `/project/${ctx.project_id}/join`,
            { method: 'POST' },
            { status: 404 }
          )
        )
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user_id, ctx.callback)
      })

      it('should call the callback with an error', function (ctx) {
        ctx.callback
          .calledWith(
            sinon.match({
              message: 'project not found',
              info: { code: 'ProjectNotFound' },
            })
          )
          .should.equal(true)
      })
    })

    describe('with an error from web', function () {
      beforeEach(function (ctx) {
        ctx.fetchUtils.fetchJson.rejects(
          new RequestFailedError(
            `/project/${ctx.project_id}/join`,
            { method: 'POST' },
            { status: 500 }
          )
        )
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user_id, ctx.callback)
      })

      it('should call the callback with an error', function (ctx) {
        ctx.callback
          .calledWith(
            sinon.match({
              message: 'non-success status code from web',
              info: { statusCode: 500 },
            })
          )
          .should.equal(true)
      })
    })

    describe('with no data from web', function () {
      beforeEach(function (ctx) {
        ctx.fetchUtils.fetchJson.resolves(null)
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user_id, ctx.callback)
      })

      it('should call the callback with an error', function (ctx) {
        ctx.callback
          .calledWith(
            sinon.match({
              message: 'no data returned from joinProject request',
            })
          )
          .should.equal(true)
      })
    })

    describe('when the project is over its rate limit', function () {
      beforeEach(function (ctx) {
        ctx.fetchUtils.fetchJson.rejects(
          new RequestFailedError(
            `/project/${ctx.project_id}/join`,
            { method: 'POST' },
            { status: 429 }
          )
        )
        ctx.WebApiManager.joinProject(ctx.project_id, ctx.user_id, ctx.callback)
      })

      it('should call the callback with a TooManyRequests error code', function (ctx) {
        ctx.callback
          .calledWith(
            sinon.match({
              message: 'rate-limit hit when joining project',
              info: {
                code: 'TooManyRequests',
              },
            })
          )
          .should.equal(true)
      })
    })
  })
})
