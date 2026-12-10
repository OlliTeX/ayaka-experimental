// Dense complementary coverage for AccessTokenEncryptor (plan phase 1:
// "token encryption round-trips … fail-closed"). The existing
// AccessTokenEncryptorTests.js covers the constructor validations and the
// legacy ciphertext fixtures; this file adds the promises API, key rotation
// across two v3 labels, tamper/wrong-password/malformed failures, and
// callback error paths.
const chai = require('chai')
chai.should()
const { expect } = chai
const modulePath = '../../../index.js'
const SandboxedModule = require('sandboxed-module')

const LONG_A = '44444444444444444444444444444444444444444444444444'
const LONG_B = '55555555555555555555555555555555555555555555555555'

function makeEncryptor(settings) {
  return SandboxedModule.require(modulePath, {
    globals: { Buffer, require, module: {}, __dirname: __dirname },
    requires: { crypto: require('crypto') },
  })
}

describe('AccessTokenEncryptor (dense)', function () {
  describe('promises API', function () {
    it('round-trips through encryptJson/decryptToJson', async function () {
      const AccessTokenEncryptor = makeEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      const enc = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      expect(enc).to.be.an('object')
      // the module exports the class itself; construct with settings
      const inst = new (require(modulePath))({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      const secret = { token: 'olp_secret', nested: { unicode: 'üñíçø∂é' } }
      const encrypted = await inst.promises.encryptJson(secret)
      expect(encrypted).to.match(/^2026\.3-v3:[0-9a-f]+:[A-Za-z0-9+/=]+:[0-9a-f]+$/)
      const decrypted = await inst.promises.decryptToJson(encrypted)
      expect(decrypted).to.deep.equal(secret)
    })

    it('produces different ciphertext each time (random salt+iv)', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      const a = await inst.promises.encryptJson({ x: 1 })
      const b = await inst.promises.encryptJson({ x: 1 })
      expect(a).to.not.equal(b)
    })
  })

  describe('rotation across two v3 labels', function () {
    it('decrypts ciphertexts from both labels and survives a default switch', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const old = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A, '2026.4-v3': LONG_B },
      })
      const cipherOld = await old.promises.encryptJson({ who: 'old' })
      // rotated deployment: default is the NEW label, old still decryptable
      const rotated = new AccessTokenEncryptor({
        cipherLabel: '2026.4-v3',
        cipherPasswords: { '2026.3-v3': LONG_A, '2026.4-v3': LONG_B },
      })
      const cipherNew = await rotated.promises.encryptJson({ who: 'new' })
      expect(await rotated.promises.decryptToJson(cipherOld)).to.deep.equal({ who: 'old' })
      expect(await rotated.promises.decryptToJson(cipherNew)).to.deep.equal({ who: 'new' })
      // and the label prefix drives routing, not the default scheme
      expect(cipherOld.split(':', 1)[0]).to.equal('2026.3-v3')
      expect(cipherNew.split(':', 1)[0]).to.equal('2026.4-v3')
    })
  })

  describe('failure modes', function () {
    it('throws when the ciphertext is tampered with', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      const encrypted = await inst.promises.encryptJson({ x: 1 })
      const parts = encrypted.split(':')
      // flip a character in the ciphertext segment
      const ct = parts[2]
      parts[2] = (ct[0] === 'A' ? 'B' : 'A') + ct.slice(1)
      let threw = false
      try {
        await inst.promises.decryptToJson(parts.join(':'))
      } catch (err) {
        threw = true
        expect(err.message).to.be.a('string')
      }
      expect(threw).to.equal(true)
    })

    it('throws when decrypting with the wrong password', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const enc = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      const encrypted = await enc.promises.encryptJson({ x: 1 })
      const dec = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_B },
      })
      let threw = false
      try {
        await dec.promises.decryptToJson(encrypted)
      } catch (err) {
        threw = true
      }
      expect(threw).to.equal(true)
    })

    it('throws on a malformed ciphertext string', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      let threw = false
      try {
        await inst.promises.decryptToJson('2026.3-v3:toofew')
      } catch (err) {
        threw = true
      }
      expect(threw).to.equal(true)
    })

    it('routes unknown label prefixes to an error', async function () {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      let threw = false
      try {
        await inst.promises.decryptToJson('9999.9-v3:aabb::')
      } catch (err) {
        threw = true
        expect(err.message).to.match(/unknown access-token-encryptor label/)
      }
      expect(threw).to.equal(true)
    })
  })

  describe('callback API error paths', function () {
    it('passes the failure to the callback', function (done) {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      inst.decryptToJson('2026.3-v3:zz::', err => {
        expect(err).to.be.an('error')
        done()
      })
    })

    it('passes the result to the callback on success', function (done) {
      const AccessTokenEncryptor = require(modulePath)
      const inst = new AccessTokenEncryptor({
        cipherLabel: '2026.3-v3',
        cipherPasswords: { '2026.3-v3': LONG_A },
      })
      inst.encryptJson({ ok: true }, (err, encrypted) => {
        expect(err).to.equal(null)
        expect(encrypted).to.be.a('string')
        inst.decryptToJson(encrypted, (err2, obj) => {
          expect(err2).to.equal(null)
          expect(obj).to.deep.equal({ ok: true })
          done()
        })
      })
    })
  })
})
