import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

// Dense coverage of the login-register module (fork-maintained; upstream
// #195 signup name fields live here too). Pattern mirrors the oauth2-server
// module tests: vi.doMock the app/src dependencies in beforeEach, re-import
// the controller per test.

const CONTROLLER = '../../../../../modules/login-register/app/src/RegisterController.mjs'
const LOGIN_CONTROLLER = '../../../../../modules/login-register/app/src/LoginController.mjs'

const ENV_KEYS = ['OVERLEAF_ALLOW_PUBLIC_REGISTRATION', 'OVERLEAF_DISABLE_LOCAL_LOGIN']

let savedEnv = {}
let savedSettings

// ---- fakes ----------------------------------------------------------------
function mockRes() {
  const res = {
    statusCode: null,
    jsonBody: undefined,
    rendered: null,
    redirected: null,
    sentStatus: null,
  }
  res.status = code => {
    res.statusCode = code
    return res
  }
  res.json = body => {
    res.jsonBody = body
    return res
  }
  res.sendStatus = code => {
    res.sentStatus = code
    return res
  }
  res.render = (view, locals) => {
    res.rendered = { view, locals }
    return res
  }
  res.redirect = to => {
    res.redirected = to
    return res
  }
  return res
}

function mockReq({ query = {}, body = {}, user = null, ip = '1.2.3.4' } = {}) {
  return { query, body, user, ip, csrfToken: () => 'csrf-tok', session: {} }
}

const flush = () => new Promise(resolve => setImmediate(resolve))

describe('login-register module', function () {
  let deps

  beforeEach(function () {
    savedEnv = {}
    for (const key of ENV_KEYS) savedEnv[key] = process.env[key]
    delete process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION
    delete process.env.OVERLEAF_DISABLE_LOCAL_LOGIN

    deps = {
      registerNewUserAndSendActivationEmail: sinon.stub(),
      registerNewUser: sinon.stub(),
      validateEmail: sinon.stub().returns(null),
      validatePassword: sinon.stub().returns(null),
      getDomain: sinon.stub(),
      parseEmail: sinon.stub(),
      checkPasswordForReuse: sinon.stub().resolves(false),
      addEntryInBackground: sinon.stub(),
      getUserByAnyEmail: sinon.stub().resolves(null),
      getMessagesForSurface: sinon.stub().resolves([]),
      getRedirectFromSession: sinon.stub().returns(null),
      setRedirectInSession: sinon.stub(),
      addEndpointToLoginWhitelist: sinon.stub(),
      userUpdate: null,
    }

    vi.doMock('../../../../../app/src/Features/User/UserRegistrationHandler.mjs', () => ({
      default: {
        registerNewUserAndSendActivationEmail: deps.registerNewUserAndSendActivationEmail,
        registerNewUser: deps.registerNewUser,
      },
    }))
    vi.doMock('../../../../../app/src/Features/Authentication/AuthenticationManager.mjs', () => ({
      default: {
        validateEmail: deps.validateEmail,
        validatePassword: deps.validatePassword,
      },
    }))
    vi.doMock('../../../../../app/src/Features/Helpers/EmailHelper.mjs', () => ({
      default: { getDomain: deps.getDomain, parseEmail: deps.parseEmail },
    }))
    vi.doMock('../../../../../app/src/Features/Authentication/HaveIBeenPwned.mjs', () => ({
      default: { promises: { checkPasswordForReuse: deps.checkPasswordForReuse } },
    }))
    vi.doMock('../../../../../app/src/Features/User/UserAuditLogHandler.mjs', () => ({
      default: { addEntryInBackground: deps.addEntryInBackground },
    }))
    vi.doMock('../../../../../app/src/Features/User/UserGetter.mjs', () => ({
      default: { promises: { getUserByAnyEmail: deps.getUserByAnyEmail } },
    }))
    vi.doMock('../../../../../app/src/Features/SystemMessages/SystemMessageManager.mjs', () => ({
      default: { promises: { getMessagesForSurface: deps.getMessagesForSurface } },
    }))
    vi.doMock('../../../../../app/src/Features/Authentication/AuthenticationController.mjs', () => ({
      default: {
        getRedirectFromSession: deps.getRedirectFromSession,
        setRedirectInSession: deps.setRedirectInSession,
        addEndpointToLoginWhitelist: deps.addEndpointToLoginWhitelist,
      },
    }))
    vi.doMock('../../../../../app/src/models/User.mjs', () => ({
      User: {
        updateOne: (filter, update) => ({
          exec: async () => {
            deps.userUpdate = { filter, update }
            return {}
          },
        }),
      },
    }))
    vi.doMock('../../../../../app/src/Features/Security/RateLimiterMiddleware.mjs', () => ({
      default: { rateLimit: () => (req, res, next) => next() },
    }))
    vi.doMock('../../../../../app/src/Features/Captcha/CaptchaMiddleware.mjs', () => ({
      default: { validateCaptcha: () => (req, res, next) => next() },
    }))
    vi.doMock('../../../../../app/src/infrastructure/RateLimiter.mjs', () => ({
      RateLimiter: class {},
    }))
  })

  afterEach(function () {
    vi.restoreAllMocks()
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    if (savedSettings && deps.Settings) {
      for (const [k, v] of Object.entries(savedSettings)) deps.Settings[k] = v
    }
    savedSettings = null
    sinon.restore()
  })

  const getSettings = async () => (await import('@overleaf/settings')).default

  describe('localLoginDisabled', function () {
    it('is true only with the env flag AND an external auth method enabled', async function () {
      const Settings = await getSettings()
      savedSettings = { ldap: Settings.ldap, saml: Settings.saml, oidc: Settings.oidc }
      const { localLoginDisabled } = await import(LOGIN_CONTROLLER)
      Settings.ldap = undefined
      Settings.saml = undefined
      Settings.oidc = undefined
      process.env.OVERLEAF_DISABLE_LOCAL_LOGIN = 'true'
      expect(localLoginDisabled()).to.equal(false)
      Settings.oidc = { enable: true }
      expect(localLoginDisabled()).to.equal(true)
      process.env.OVERLEAF_DISABLE_LOCAL_LOGIN = 'TRUE'
      expect(localLoginDisabled()).to.equal(false) // strict compare
      delete process.env.OVERLEAF_DISABLE_LOCAL_LOGIN
      expect(localLoginDisabled()).to.equal(false)
    })
  })

  describe('loginPage locals (fork knobs)', function () {
    it('passes the intro/support text knobs and system messages to the view', async function () {
      const Settings = await getSettings()
      savedSettings = { nav: Settings.nav }
      Settings.nav = {
        login_support_title: 'Welcome',
        login_support_text: 'support-html',
        login_intro_text: 'intro-html',
      }
      deps.getMessagesForSurface.resolves([{ id: 1 }])
      const controller = (await import(LOGIN_CONTROLLER)).default
      const res = mockRes()
      await controller.loginPage(mockReq({ query: {} }), res, () => {})
      expect(res.rendered.locals.title).to.equal('Welcome')
      expect(res.rendered.locals.login_intro_text).to.equal('intro-html')
      expect(res.rendered.locals.login_support_text).to.equal('support-html')
      expect(res.rendered.locals.systemMessages).to.deep.equal([{ id: 1 }])
      expect(res.rendered.locals.metadata.robotsNoindexNofollow).to.equal(false)
      expect(res.rendered.view).to.match(/views\/user\/login$/)
    })

    it('marks noindex when query params are present and stores the redir target', async function () {
      const Settings = await getSettings()
      savedSettings = { nav: Settings.nav }
      Settings.nav = {}
      const controller = (await import(LOGIN_CONTROLLER)).default
      const res = mockRes()
      await controller.loginPage(mockReq({ query: { redir: '/project/123' } }), res, () => {})
      expect(res.rendered.locals.metadata.robotsNoindexNofollow).to.equal(true)
      expect(deps.setRedirectInSession.calledOnce).to.equal(true)
      expect(deps.setRedirectInSession.firstCall.args[1]).to.equal('/project/123')
    })

    it('does not override an existing session redirect', async function () {
      const Settings = await getSettings()
      savedSettings = { nav: Settings.nav }
      Settings.nav = {}
      deps.getRedirectFromSession.returns('/somewhere-else')
      const controller = (await import(LOGIN_CONTROLLER)).default
      const res = mockRes()
      await controller.loginPage(mockReq({ query: { redir: '/project/123' } }), res, () => {})
      expect(deps.setRedirectInSession.called).to.equal(false)
    })
  })

  describe('RegisterController.registerWithEmail', function () {
    const load = async () => (await import(CONTROLLER)).default

    it('422s on a missing or empty email', async function () {
      const controller = await load()
      for (const body of [{}, { email: null }, { email: '' }]) {
        const res = mockRes()
        await controller.registerWithEmail(mockReq({ body }), res, () => {})
        expect(res.sentStatus).to.equal(422)
      }
    })

    it('400s with the validator message on an invalid email format', async function () {
      const controller = await load()
      deps.validateEmail.returns({ message: 'Invalid email' })
      const res = mockRes()
      await controller.registerWithEmail(mockReq({ body: { email: 'not-an-email' } }), res, () => {})
      expect(res.statusCode).to.equal(400)
      expect(res.jsonBody.message).to.deep.equal({ type: 'error', text: 'Invalid email' })
    })

    it.each([
      ['@example.com', 'other.org', 400],
      ['@example.com', 'example.com', 200],
      ['@*.example.com', 'sub.example.com', 200],
      ['@*.example.com', 'example.com', 400],
      ['@*', 'anything.test', 200],
    ])('domain allowlist %s vs %s → %s', async function (pattern, domain, expectedStatus) {
      const controller = await load()
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = pattern
      deps.validateEmail.returns(null)
      deps.getDomain.returns(domain)
      deps.parseEmail.returns({ primary_email: `user@${domain}` })
      deps.getUserByAnyEmail.resolves(null)
      deps.registerNewUserAndSendActivationEmail.callsFake((parsed, cb) => cb(null, { _id: 'u1' }, null))
      const res = mockRes()
      await controller.registerWithEmail(mockReq({ body: { email: `user@${domain}` } }), res, () => {})
      await flush()
      expect(res.statusCode === null ? res.sentStatus : res.statusCode).to.equal(expectedStatus)
      if (expectedStatus === 400) {
        expect(res.jsonBody.message).to.equal('Email domain not allowed for registration')
        expect(deps.registerNewUserAndSendActivationEmail.called).to.equal(false)
      } else {
        expect(deps.registerNewUserAndSendActivationEmail.calledOnce).to.equal(true)
      }
    })

    it('registers new users: audit entry, cleaned names, success message', async function () {
      const controller = await load()
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = '@example.com'
      deps.validateEmail.returns(null)
      deps.getDomain.returns('example.com')
      deps.parseEmail.returns({ primary_email: 'new.user@example.com', emails: [] })
      deps.getUserByAnyEmail.resolves(null)
      deps.registerNewUserAndSendActivationEmail.callsFake((parsed, cb) => cb(null, { _id: 'u-new' }, null))
      const res = mockRes()
      await controller.registerWithEmail(
        mockReq({ body: { email: 'New.User@example.com', first_name: '  New \u0007 ', last_name: 'User' } }),
        res,
        () => {}
      )
      await flush()
      expect(res.statusCode).to.equal(200)
      expect(res.jsonBody.message).to.match(/Registration successful/)
      expect(deps.registerNewUserAndSendActivationEmail.firstCall.args[0]).to.deep.equal({
        primary_email: 'new.user@example.com',
        emails: [],
      })
      expect(deps.addEntryInBackground.calledOnce).to.equal(true)
      expect(deps.addEntryInBackground.firstCall.args[1]).to.equal('create-account')
      // the name update ran with cleaned values
      expect(deps.userUpdate).to.not.equal(null)
      // sanitizeControlCharacters ESCAPES control chars to literal \uXXXX text
      // (then cleanName trims) — assert the real contract, not stripped output
      expect(deps.userUpdate.update.$set.first_name).to.equal('New \\u0007')
      expect(deps.userUpdate.update.$set.last_name).to.equal('User')
    })

    it('skips the audit entry and name update for an existing account', async function () {
      const controller = await load()
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = '@example.com'
      deps.validateEmail.returns(null)
      deps.getDomain.returns('example.com')
      deps.parseEmail.returns({ primary_email: 'existing@example.com' })
      deps.getUserByAnyEmail.resolves({ _id: 'existing-id' })
      deps.registerNewUserAndSendActivationEmail.callsFake((parsed, cb) => cb(null, { _id: 'existing-id' }, null))
      const res = mockRes()
      await controller.registerWithEmail(mockReq({ body: { email: 'existing@example.com' } }), res, () => {})
      await flush()
      expect(res.statusCode).to.equal(200)
      expect(deps.addEntryInBackground.called).to.equal(false)
      expect(deps.userUpdate).to.equal(null)
    })

    it('passes registration errors to next()', async function () {
      const controller = await load()
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = '@example.com'
      deps.validateEmail.returns(null)
      deps.getDomain.returns('example.com')
      deps.parseEmail.returns({})
      deps.getUserByAnyEmail.resolves(null)
      deps.registerNewUserAndSendActivationEmail.callsFake((parsed, cb) => cb(new Error('boom'), null, null))
      const res = mockRes()
      const next = sinon.stub()
      await controller.registerWithEmail(mockReq({ body: { email: 'x@example.com' } }), res, next)
      expect(next.calledOnce).to.equal(true)
      expect(next.firstCall.args[0].message).to.equal('boom')
    })
  })

  describe('RegisterController.registerWithUsernameAndPassword', function () {
    const load = async () => (await import(CONTROLLER)).default

    it('422s on missing email or password', async function () {
      const controller = await load()
      for (const body of [{}, { email: 'a@b.c' }, { password: 'x' }, { email: '', password: '' }]) {
        const res = mockRes()
        await controller.registerWithUsernameAndPassword(mockReq({ body }), res, () => {})
        expect(res.sentStatus).to.equal(422)
      }
    })

    it('400s on an invalid email and on an invalid password', async function () {
      const controller = await load()
      deps.validateEmail.returns({ message: 'Invalid email' })
      let res = mockRes()
      await controller.registerWithUsernameAndPassword(mockReq({ body: { email: 'bad', password: 'valid-password' } }), res, () => {})
      expect(res.statusCode).to.equal(400)
      deps.validateEmail.returns(null)
      deps.validatePassword.returns({ message: 'Weak password' })
      res = mockRes()
      await controller.registerWithUsernameAndPassword(mockReq({ body: { email: 'a@b.c', password: 'weak' } }), res, () => {})
      expect(res.statusCode).to.equal(400)
      expect(res.jsonBody.message.text).to.equal('Weak password')
    })

    it('rejects a breached password', async function () {
      const controller = await load()
      deps.checkPasswordForReuse.resolves(true)
      const res = mockRes()
      await controller.registerWithUsernameAndPassword(mockReq({ body: { email: 'a@b.c', password: 'password123' } }), res, () => {})
      expect(res.statusCode).to.equal(400)
      expect(res.jsonBody.message.key).to.equal('password-must-be-strong')
      expect(deps.registerNewUser.called).to.equal(false)
    })

    it('continues registration when the HIBP check errors', async function () {
      const controller = await load()
      deps.checkPasswordForReuse.rejects(new Error('hibp down'))
      deps.registerNewUser.callsFake((details, cb) => cb(null, { _id: 'u1' }))
      const res = mockRes()
      await controller.registerWithUsernameAndPassword(mockReq({ body: { email: 'a@b.c', password: 'good-password' } }), res, () => {})
      await flush()
      expect(deps.registerNewUser.calledOnce).to.equal(true)
      expect(res.jsonBody).to.deep.equal({ redir: '/login' })
      expect(deps.addEntryInBackground.calledOnce).to.equal(true)
    })

    it('surfaces registration errors as 400 with the provider message', async function () {
      const controller = await load()
      deps.registerNewUser.callsFake((details, cb) => cb(new Error('Email already in use'), null))
      const res = mockRes()
      await controller.registerWithUsernameAndPassword(mockReq({ body: { email: 'a@b.c', password: 'good-password' } }), res, () => {})
      expect(res.statusCode).to.equal(400)
      expect(res.jsonBody.message).to.equal('Email already in use')
    })

    it('cleans names before registering', async function () {
      const controller = await load()
      let captured
      deps.registerNewUser.callsFake((details, cb) => { captured = details; cb(null, { _id: 'u1' }) })
      const res = mockRes()
      await controller.registerWithUsernameAndPassword(
        mockReq({ body: { email: 'a@b.c', password: 'good-password', first_name: ' Ana\u0000 ', last_name: ' Garcia ' } }),
        res,
        () => {}
      )
      expect(captured.first_name).to.equal('Ana\\u0000') // escaped, not stripped
      expect(captured.last_name).to.equal('Garcia')
      expect(captured.analyticsId).to.be.a('string')
    })
  })

  describe('RegisterController.registerPage', function () {
    const load = async () => (await import(CONTROLLER)).default

    it('redirects logged-in users away', async function () {
      const controller = await load()
      const res = mockRes()
      await controller.registerPage(mockReq({ user: { _id: 'u1' } }), res, () => {})
      expect(res.redirected).to.equal('/')
    })

    it('shows the password field only for OVERLEAF_ALLOW_PUBLIC_REGISTRATION=true', async function () {
      const controller = await load()
      deps.getMessagesForSurface.resolves([{ id: 9 }])
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = 'true'
      let res = mockRes()
      await controller.registerPage(mockReq({}), res, () => {})
      expect(res.rendered.locals.showPasswordField).to.equal(true)
      expect(res.rendered.locals.csrfToken).to.equal('csrf-tok')
      expect(res.rendered.locals.systemMessages).to.deep.equal([{ id: 9 }])
      process.env.OVERLEAF_ALLOW_PUBLIC_REGISTRATION = '@example.com'
      res = mockRes()
      await controller.registerPage(mockReq({}), res, () => {})
      expect(res.rendered.locals.showPasswordField).to.equal(false)
    })
  })
})
