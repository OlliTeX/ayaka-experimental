import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import { setReqValidationModeForTests } from '@overleaf/validation-tools'

const modulePath = '../../../../app/src/Features/SamlLog/SamlLogHandler.mjs'

describe('SamlLogHandler', function () {
  let SamlLog, SamlLogHandler

  let data, providerId, samlLog, sessionId

  beforeEach(async function (ctx) {
    samlLog = {
      save: sinon.stub(),
    }
    SamlLog = function () {
      return samlLog
    }

    ctx.logger = {
      error: sinon.stub(),
    }
    vi.doMock('@overleaf/logger', () => ({
      default: ctx.logger,
    }))

    vi.doMock('../../../../app/src/models/SamlLog', () => ({ SamlLog }))

    ctx.Modules = {
      promises: {
        hooks: { fire: sinon.stub().resolves([['providerId']]) },
      },
    }
    vi.doMock('../../../../app/src/infrastructure/Modules.mjs', () => ({
      default: ctx.Modules,
    }))

    SamlLogHandler = (await import(modulePath)).default

    data = { foo: true }
    providerId = 'provider-id'
    sessionId = 'session-id'
  })

  describe('with valid data object', function () {
    beforeEach(async function () {
      await SamlLogHandler.promises.log(
        {
          session: { saml: { providerId } },
          sessionID: sessionId,
          path: '/saml/ukamf',
        },
        data
      )
    })

    it('should log data', function () {
      samlLog.providerId.should.equal(providerId)
      samlLog.sessionId.should.equal(sessionId.substr(0, 8))
      samlLog.jsonData.should.equal(
        JSON.stringify({
          foo: true,
          samlSession: { providerId: 'provider-id' },
        })
      )
      expect(samlLog.data).to.be.undefined
      samlLog.save.should.have.been.calledOnce
    })
  })

  describe('with a request binding token in the session', function () {
    beforeEach(async function () {
      data.samlSessionOld = {
        providerId,
        bindingToken: 'secret-old',
      }
      await SamlLogHandler.promises.log(
        {
          session: {
            saml: { providerId, bindingToken: 'secret-token' },
          },
          sessionID: sessionId,
          path: '/saml/ukamf',
        },
        data
      )
    })

    it('should not write the token to the log', function () {
      expect(samlLog.jsonData).not.to.contain('secret-token')
      expect(samlLog.jsonData).not.to.contain('secret-old')
      expect(JSON.parse(samlLog.jsonData).samlSession).to.deep.equal({
        providerId,
      })
      expect(JSON.parse(samlLog.jsonData).samlSessionOld).to.deep.equal({
        providerId,
      })
    })
  })

  describe('with a key path through an array', function () {
    beforeEach(async function (ctx) {
      ctx.Modules.promises.hooks.fire.resolves([
        [
          'providerId',
          'groupSSOTestResult.success',
          'groupSSOTestResult.errors.code',
          'groupSSOTestResult.errors.message',
        ],
      ])
      await SamlLogHandler.promises.log(
        {
          session: {
            saml: {
              providerId,
              groupSSOTestResult: {
                success: false,
                errors: [
                  { code: 'A', message: 'first', i18nKey: 'k1' },
                  'plain string error',
                  { code: 'B', message: 'second', i18nKey: 'k2' },
                ],
                samlResponseXml: '<secret/>',
              },
            },
          },
          sessionID: sessionId,
          path: '/saml/ukamf',
        },
        data
      )
    })

    it('should log the listed keys of every array item', function () {
      expect(JSON.parse(samlLog.jsonData).samlSession).to.deep.equal({
        providerId,
        groupSSOTestResult: {
          success: false,
          errors: [
            { code: 'A', message: 'first' },
            {},
            { code: 'B', message: 'second' },
          ],
        },
      })
      expect(samlLog.jsonData).not.to.contain('<secret/>')
      expect(samlLog.jsonData).not.to.contain('k1')
    })
  })

  describe('when the secret keys hook rejects', function () {
    beforeEach(async function (ctx) {
      ctx.Modules.promises.hooks.fire.rejects(new Error('hook failed'))
      data.samlSessionOld = { providerId, bindingToken: 'secret-old' }
      await SamlLogHandler.promises.log(
        {
          session: {
            saml: { providerId, bindingToken: 'secret-token' },
          },
          path: '/saml/ukamf',
        },
        data
      )
    })

    it('should log without the session and still save', function (ctx) {
      expect(samlLog.jsonData).not.to.contain('secret-token')
      expect(samlLog.jsonData).not.to.contain('secret-old')
      const logged = JSON.parse(samlLog.jsonData)
      expect(logged.samlSession).to.be.undefined
      expect(logged.samlSessionOld).to.be.undefined
      expect(logged.foo).to.equal(true)
      samlLog.save.should.have.been.calledOnce
      ctx.logger.error.should.have.been.calledOnce
    })
  })

  describe('when a json stringify error occurs', function () {
    beforeEach(async function () {
      const circularRef = {}
      circularRef.circularRef = circularRef

      await SamlLogHandler.promises.log(
        {
          session: { saml: { providerId } },
          sessionID: sessionId,
          path: '/saml/ukamf',
        },
        circularRef
      )
    })

    it('should log without data and log error', function (ctx) {
      samlLog.providerId.should.equal(providerId)
      samlLog.sessionId.should.equal(sessionId.substr(0, 8))
      expect(samlLog.data).to.be.undefined
      expect(samlLog.jsonData).to.be.undefined
      samlLog.save.should.have.been.calledOnce
      ctx.logger.error.should.have.been.calledOnce.and.calledWithMatch(
        { providerId, sessionId: sessionId.substr(0, 8) },
        'SamlLog JSON.stringify Error'
      )
    })
  })

  describe('when logging error occurs', function () {
    let err

    beforeEach(async function () {
      err = new Error()
      samlLog.save = sinon.stub().rejects(err)

      await SamlLogHandler.promises.log(
        {
          session: { saml: { universityId: providerId } },
          sessionID: sessionId,
          path: '/saml/ukamf',
        },
        data
      )
    })

    it('should log error', function (ctx) {
      ctx.logger.error.should.have.been.calledOnce.and.calledWithMatch(
        {
          err,
          sessionId: sessionId.substr(0, 8),
        },
        'SamlLog Error'
      )
    })
  })

  describe('with /saml/group-sso path', function () {
    let err

    beforeEach(async function () {
      err = new Error()
      samlLog.save = sinon.stub().rejects(err)

      await SamlLogHandler.promises.log(
        {
          session: { saml: { universityId: providerId } },
          sessionID: sessionId,
          path: '/saml/group-sso',
        },
        data
      )
    })

    it('should log error', function (ctx) {
      ctx.logger.error.should.have.been.calledOnce.and.calledWithMatch(
        {
          err,
          sessionId: sessionId.substr(0, 8),
        },
        'SamlLog Error'
      )
    })
  })

  describe('with a path not in the allow list', function () {
    let err

    beforeEach(async function () {
      err = new Error()
      samlLog.save = sinon.stub().rejects(err)

      await SamlLogHandler.promises.log(
        {
          session: { saml: { universityId: providerId } },
          sessionID: sessionId,
          path: '/unsupported',
        },
        data
      )
    })

    it('should not log any error', function (ctx) {
      ctx.logger.error.should.not.have.been.called
    })
  })

  describe('with an error and a saml request body', function () {
    function makeReq(body) {
      return {
        session: { saml: { providerId } },
        sessionID: sessionId,
        path: '/saml/ukamf',
        logger: { addFields: sinon.stub() },
        body,
      }
    }

    afterEach(function () {
      setReqValidationModeForTests(null)
    })

    it('should log the email and SAMLResponse fields', async function () {
      await SamlLogHandler.promises.log(
        makeReq({
          email: 'user@example.com',
          SAMLResponse: 'encoded-response',
        }),
        { error: new Error('boom') }
      )

      const loggedData = JSON.parse(samlLog.jsonData)
      expect(loggedData.body).to.deep.equal({
        email: 'user@example.com',
        SAMLResponse: 'encoded-response',
      })
      samlLog.save.should.have.been.calledOnce
    })

    it('should still log by default when the body fails schema validation', async function (ctx) {
      setReqValidationModeForTests('log')
      await SamlLogHandler.promises.log(
        makeReq({ email: { nested: 'not-a-string' } }),
        { error: new Error('boom') }
      )

      const loggedData = JSON.parse(samlLog.jsonData)
      expect(loggedData.body).to.deep.equal({
        email: { nested: 'not-a-string' },
      })
      samlLog.save.should.have.been.calledOnce
      ctx.logger.error.should.not.have.been.called
    })

    it('should not save and should log an error when REQ_VALIDATION_MODE=enforce', async function (ctx) {
      setReqValidationModeForTests('enforce')

      await SamlLogHandler.promises.log(
        makeReq({ email: { nested: 'not-a-string' } }),
        { error: new Error('boom') }
      )

      samlLog.save.should.not.have.been.called
      ctx.logger.error.should.have.been.calledOnce.and.calledWithMatch(
        { providerId, sessionId: sessionId.substr(0, 8) },
        'SamlLog Error'
      )
    })
  })
})
