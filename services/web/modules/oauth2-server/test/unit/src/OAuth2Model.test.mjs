import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import mongodb from 'mongodb-legacy'
import SecretsHelper from '../../../app/src/SecretsHelper.mjs'

const { ObjectId } = mongodb

// Dense coverage of the OAuth2Model surface behind the oauth2-server module:
// getRefreshToken, getClient, saveToken, verifyScope, validateScope,
// getUserFromClient. (getAccessToken hash-only lookup semantics live in
// OAuthTokenType.test.mjs.) Mirrors that file's vi.doMock pattern.
const modelPath = new URL('../../../app/src/OAuth2Model.mjs', import.meta.url)

const chain = result => {
  const q = {
    lean: () => q,
    populate: () => q,
    exec: async () => result,
  }
  return q
}

describe('OAuth2Model', function () {
  beforeEach(async function (ctx) {
    ctx.userId = new ObjectId()
    ctx.clientDoc = {
      _id: new ObjectId(),
      id: 'client-id-1',
      clientSecret: SecretsHelper.hashSecret('the-plain-secret'),
      redirectUris: ['https://app/cb'],
      grants: ['authorization_code'],
      scopes: ['read', 'write'],
      pkceEnabled: false,
    }
    ctx.db = {
      oauthAccessTokens: {
        findOne: sinon.stub().callsFake(() => chain(null)),
        updateOne: sinon.stub().resolves(),
      },
      oauthApplications: { findOne: sinon.stub().callsFake(() => chain(null)) },
      oauthAuthorizationCodes: { findOne: sinon.stub().resolves(null) },
    }
    ctx.createdTokens = []
    vi.doMock('../../../../../app/src/infrastructure/mongodb.mjs', () => ({ db: ctx.db }))
    vi.doMock('../../../../../app/src/models/OauthApplication.mjs', () => ({
      OauthApplication: {
        findOne: filter =>
          filter && filter.id === ctx.clientDoc.id ? chain(ctx.clientDoc) : chain(null),
      },
    }))
    vi.doMock('../../../../../app/src/models/OauthAccessToken.mjs', () => ({
      OauthAccessToken: {
        create: sinon.stub().callsFake(async doc => {
          ctx.createdTokens.push(doc)
          return doc
        }),
        findOne: filter => ctx.db.oauthAccessTokens.findOne(filter),
      },
    }))
    vi.doMock('../../../../../app/src/models/OauthAuthorizationCode.mjs', () => ({
      OauthAuthorizationCode: {},
    }))
    ctx.Model = (await import(modelPath.href)).default
  })

  describe('getRefreshToken', function () {
    it('returns null for an unknown refresh token', async function (ctx) {
      expect(await ctx.Model.getRefreshToken('nope')).to.equal(null)
    })

    it('returns null for an expired refresh token', async function (ctx) {
      ctx.db.oauthAccessTokens.findOne = sinon.stub().callsFake(() =>
        chain({
          refreshToken: 'hashed-refresh',
          refreshTokenExpiresAt: new Date(Date.now() - 1000),
          scope: 'read',
          oauthApplication_id: null,
          user_id: null,
        })
      )
      expect(await ctx.Model.getRefreshToken('expired')).to.equal(null)
    })

    it('returns the token shape for a valid refresh token', async function (ctx) {
      ctx.db.oauthAccessTokens.findOne = sinon.stub().callsFake(() =>
        chain({
          refreshToken: 'hashed-refresh',
          refreshTokenExpiresAt: new Date(Date.now() + 60_000),
          scope: 'read write',
          oauthApplication_id: { id: 'client-id-1', grants: ['refresh_token'] },
          user_id: { _id: ctx.userId, email: 'a@b.c', first_name: 'A', last_name: 'B' },
        })
      )
      const token = await ctx.Model.getRefreshToken('valid')
      expect(token).to.have.property('refreshToken', 'hashed-refresh')
      expect(token.scope).to.deep.equal(['read', 'write'])
      expect(token.client).to.deep.equal({ id: 'client-id-1', grants: ['refresh_token'] })
      expect(token.user).to.include({ email: 'a@b.c' })
    })
  })

  describe('getClient', function () {
    it('returns null for an unknown client id', async function (ctx) {
      expect(await ctx.Model.getClient('unknown', 'x')).to.equal(null)
    })

    it('returns null when the provided secret does not verify', async function (ctx) {
      ctx.db.oauthApplications.findOne = sinon.stub().callsFake(() => chain(ctx.clientDoc))
      expect(await ctx.Model.getClient('client-id-1', 'wrong-secret')).to.equal(null)
    })

    it('verifies the secret when one is provided and returns the client shape', async function (ctx) {
      ctx.db.oauthApplications.findOne = sinon.stub().callsFake(() => chain(ctx.clientDoc))
      const client = await ctx.Model.getClient('client-id-1', 'the-plain-secret')
      expect(client).to.have.property('id', 'client-id-1')
      expect(client.scopes).to.deep.equal(['read', 'write'])
      expect(client.clientSecret).to.equal(ctx.clientDoc.clientSecret)
    })
  })

  describe('saveToken', function () {
    it('hashes the access token, stamps the type and links user + application', async function (ctx) {
      ctx.db.oauthApplications.findOne = sinon.stub().callsFake(() => chain(ctx.clientDoc))
      await ctx.Model.saveToken(
        {
          accessToken: 'plain-token',
          accessTokenExpiresAt: new Date(Date.now() + 1000),
          scope: 'read',
        },
        { id: 'client-id-1' },
        { _id: ctx.userId }
      )
      expect(ctx.createdTokens).to.have.length(1)
      const doc = ctx.createdTokens[0]
      expect(doc.accessToken).to.equal(SecretsHelper.hashSecret('plain-token'))
      expect(doc.type).to.equal('oauth_access_token')
      expect(doc.user_id).to.equal(ctx.userId)
      expect(doc.oauthApplication_id).to.equal(ctx.clientDoc._id)
    })

    it('stores null user/application links when none are given', async function (ctx) {
      await ctx.Model.saveToken(
        { accessToken: 'plain', accessTokenExpiresAt: new Date(), scope: 'read' },
        null,
        null
      )
      expect(ctx.createdTokens).to.have.length(1)
      expect(ctx.createdTokens[0].user_id).to.equal(null)
      expect(ctx.createdTokens[0].oauthApplication_id).to.equal(null)
    })
  })

  describe('verifyScope', function () {
    it('is false when the token carries no scope', async function (ctx) {
      expect(await ctx.Model.verifyScope({}, 'read')).to.equal(false)
    })

    it('accepts only when every required scope is present', async function (ctx) {
      const token = { scope: 'read write' }
      expect(await ctx.Model.verifyScope(token, 'read')).to.equal(true)
      expect(await ctx.Model.verifyScope(token, 'read write')).to.equal(true)
      expect(await ctx.Model.verifyScope(token, ['read', 'write'])).to.equal(true)
      expect(await ctx.Model.verifyScope(token, 'read admin')).to.equal(false)
    })
  })

  describe('validateScope', function () {
    it('passes the scope through when the client declares none', async function (ctx) {
      expect(await ctx.Model.validateScope(null, { scopes: [] }, 'read write')).to.equal('read write')
    })

    it('keeps only the scopes the client offers, or false when none match', async function (ctx) {
      const client = { scopes: ['read', 'write'] }
      expect(await ctx.Model.validateScope(null, client, 'read admin')).to.equal('read')
      expect(await ctx.Model.validateScope(null, client, 'admin')).to.equal(false)
      expect(await ctx.Model.validateScope(null, client, '')).to.equal(false)
    })
  })

  describe('getUserFromClient', function () {
    it('is unsupported by design (client_credentials has no service user)', async function (ctx) {
      expect(await ctx.Model.getUserFromClient({ id: 'client-id-1' })).to.equal(null)
    })
  })
})
