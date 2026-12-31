import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const MODULE_PATH = '../../../../app/src/Features/Captcha/CaptchaMiddleware.mjs'

describe('CaptchaMiddleware', function () {
  beforeEach(async function (ctx) {
    // No siteKey configured -> validateCaptcha takes its "disabled" branch
    // and calls next() right after stripRecaptchaField, without needing to
    // stub the recaptcha siteverify network call or DeviceHistory.
    ctx.Settings = {
      recaptcha: {
        siteKey: undefined,
        disabled: {},
        trustedUsers: [],
      },
      deviceHistory: {
        cookieName: 'deviceHistory',
        entryExpiry: 90 * 24 * 60 * 60 * 1000,
        maxEntries: 10,
        secret: undefined,
      },
    }

    ctx.Metrics = {
      inc: sinon.stub(),
    }

    ctx.AuthenticationController = {
      setAuditInfo: sinon.stub(),
    }

    ctx.fetchJson = sinon
      .stub()
      .rejects(new Error('fetchJson should not be called in this test'))

    ctx.RecaptchaConfigManager = {
      isActionDisabled: sinon.stub().resolves(false),
    }

    vi.doMock('@overleaf/settings', () => ({ default: ctx.Settings }))

    vi.doMock('@overleaf/metrics', () => ({ default: ctx.Metrics }))

    vi.doMock('@overleaf/fetch-utils', () => ({ fetchJson: ctx.fetchJson }))

    vi.doMock(
      '../../../../app/src/Features/Authentication/AuthenticationController',
      () => ({ default: ctx.AuthenticationController })
    )

    vi.doMock(
      '../../../../app/src/Features/Captcha/RecaptchaConfigManager.mjs',
      () => ({ default: ctx.RecaptchaConfigManager })
    )

    ctx.CaptchaMiddleware = (await import(MODULE_PATH)).default

    ctx.res = {
      status: sinon.stub().returnsThis(),
      json: sinon.stub(),
    }
    ctx.next = sinon.stub()
  })

  describe('dynamic configuration', function () {
    it('uses the manager config instead of the static disabled flag', async function (ctx) {
      ctx.Settings.recaptcha.siteKey = 'configured-site-key'
      ctx.Settings.recaptcha.disabled.login = true
      ctx.RecaptchaConfigManager.isActionDisabled.resolves(false)
      ctx.req = {
        body: { email: 'user@example.com' },
        i18n: { translate: sinon.stub().returns('cannot verify') },
      }

      await ctx.CaptchaMiddleware.validateCaptcha('login')(
        ctx.req,
        ctx.res,
        ctx.next
      )

      expect(ctx.RecaptchaConfigManager.isActionDisabled).to.have.been.calledWith(
        'login'
      )
      expect(ctx.res.status).to.have.been.calledWith(400)
      expect(ctx.next).to.not.have.been.called
      expect(ctx.fetchJson).to.not.have.been.called
    })

    it('falls back to the static config when the manager lookup fails', async function (ctx) {
      ctx.Settings.recaptcha.siteKey = 'configured-site-key'
      ctx.Settings.recaptcha.disabled.login = true
      ctx.RecaptchaConfigManager.isActionDisabled.rejects(
        new Error('config lookup failed')
      )
      ctx.req = { body: { email: 'user@example.com' } }

      await ctx.CaptchaMiddleware.validateCaptcha('login')(
        ctx.req,
        ctx.res,
        ctx.next
      )

      expect(ctx.next).to.have.been.calledWithExactly()
      expect(ctx.fetchJson).to.not.have.been.called
      expect(ctx.Metrics.inc).to.have.been.calledWith('captcha', 1, {
        path: 'login',
        status: 'disabled',
      })
    })
  })

  describe('stripRecaptchaField (via validateCaptcha)', function () {
    async function runValidateCaptcha(ctx, body) {
      ctx.req = { body }
      await ctx.CaptchaMiddleware.validateCaptcha('login')(
        ctx.req,
        ctx.res,
        ctx.next
      )
    }

    it('strips a captcha-token string', async function (ctx) {
      await runValidateCaptcha(ctx, {
        email: 'user@example.com',
        'g-recaptcha-response': 'some-captcha-token',
      })
      expect(ctx.next).to.have.been.calledWithExactly()
      expect(ctx.req.body).to.not.have.property('g-recaptcha-response')
      expect(ctx.req.body).to.deep.equal({ email: 'user@example.com' })
    })

    it('strips an explicit null', async function (ctx) {
      await runValidateCaptcha(ctx, {
        email: 'user@example.com',
        'g-recaptcha-response': null,
      })
      expect(ctx.next).to.have.been.calledWithExactly()
      expect(ctx.req.body).to.not.have.property('g-recaptcha-response')
      expect(ctx.req.body).to.deep.equal({ email: 'user@example.com' })
    })

    it('strips an empty string', async function (ctx) {
      await runValidateCaptcha(ctx, {
        email: 'user@example.com',
        'g-recaptcha-response': '',
      })
      expect(ctx.next).to.have.been.calledWithExactly()
      expect(ctx.req.body).to.not.have.property('g-recaptcha-response')
      expect(ctx.req.body).to.deep.equal({ email: 'user@example.com' })
    })

    it('leaves a body without the field unchanged', async function (ctx) {
      const body = { email: 'user@example.com', otherField: 'value' }
      await runValidateCaptcha(ctx, body)
      expect(ctx.next).to.have.been.calledWithExactly()
      // stripRecaptchaField only reassigns req.body when the key is
      // present, so the original object reference is preserved here.
      expect(ctx.req.body).to.equal(body)
      expect(ctx.req.body).to.deep.equal({
        email: 'user@example.com',
        otherField: 'value',
      })
    })
  })
})
