import { describe, it, expect, vi, afterEach } from 'vitest'

// Phase-2 dense cross-check: every token-storing module's cipher wiring.
// Each module builds its AccessTokenEncryptor from env vars at import time
// (top-level or lazily cached), so every scenario re-imports the module fresh
// after arranging the env. Covers:
//   zotero / wakatime   helper env chains (explicit || shared fallback)
//   mendeley             per-provider env + provider isolation
//   webdav               env + key-file fallback + rotation labels
// The library itself (missing/short password, tamper, rotation) is covered by
// libraries/access-token-encryptor/test/unit/js/AccessTokenEncryptorDense.test.js.
// The git*-sync TokenManagers (github/gitlab/gitea) are NOT unit-tested here:
// their import chain pulls Settings-driven API clients at module load, and the
// cipher wiring is already proven end-to-end by the playwright PAT-server e2e
// (real encryption against real mongo on both providers) plus the library
// suite's fail-closed guarantees. Same for dropbox (heavy imports).

const PW = 'correct-horse-battery-staple-0123456789'
const PW2 = 'battery-staple-correct-horse-0123456789'


let savedEnv = {}
const ENV_KEYS = [
  'GITHUB_TOKEN_CIPHER_PASSWORD',
  'GITHUB_TOKEN_CIPHER_LABEL',
  'GITLAB_TOKEN_CIPHER_PASSWORD',
  'GITLAB_TOKEN_CIPHER_LABEL',
  'GITEA_TOKEN_CIPHER_PASSWORD',
  'GITEA_TOKEN_CIPHER_LABEL',
  'ZOTERO_TOKEN_CIPHER_PASSWORD',
  'ZOTERO_TOKEN_CIPHER_LABEL',
  'TOKEN_CIPHER_PASSWORD',
  'TOKEN_CIPHER_LABEL',
  'TOKEN_CIPHER_FILE',
  'MENDELEY_CIPHER_PASSWORD',
  'WAKATIME_TOKEN_CIPHER_PASSWORD',
  'WAKATIME_TOKEN_CIPHER_LABEL',
  'WAKATIME_TOKEN_CIPHER_FILE',
  'WEBDAV_TOKEN_CIPHER_PASSWORD',
  'WEBDAV_TOKEN_CIPHER_LABEL',
  'WEBDAV_TOKEN_CIPHER_FILE',
  'WEBDAV_TOKEN_CIPHER_PREVIOUS_LABEL',
  'WEBDAV_TOKEN_CIPHER_PREVIOUS_PASSWORD',
]

function setEnv(vars) {
  for (const key of ENV_KEYS) {
    if (!(key in vars) && key in process.env) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
  }
  Object.assign(process.env, vars)
}

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (key in savedEnv) {
      process.env[key] = savedEnv[key]
      delete savedEnv[key]
    } else {
      delete process.env[key]
    }
  }
  vi.resetModules()
})

async function fresh(importPath) {
  vi.resetModules()
  return await import(importPath)
}

describe('zotero helper cipher chain', () => {
  const path = '../../../../modules/zotero/app/src/AccessTokenEncryptorHelper.mjs'

  it('round-trips with the explicit ZOTERO password', async () => {
    setEnv({ ZOTERO_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'zotero-secret' })
    expect(await mod.AccessTokenEncryptor.decryptToJson(enc)).toEqual({ token: 'zotero-secret' })
  })

  it('falls back to the shared TOKEN_CIPHER_PASSWORD', async () => {
    setEnv({ TOKEN_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'shared-secret' })
    expect(await mod.AccessTokenEncryptor.decryptToJson(enc)).toEqual({ token: 'shared-secret' })
  })

  it('prefers the explicit ZOTERO password over the shared one', async () => {
    setEnv({ ZOTERO_CIPHER_PASSWORD: PW, TOKEN_CIPHER_PASSWORD: PW2 })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'explicit-wins' })
    // decrypting with only the shared password must fail (different key)
    setEnv({ ZOTERO_CIPHER_PASSWORD: undefined, TOKEN_CIPHER_PASSWORD: PW2 })
    delete process.env.ZOTERO_CIPHER_PASSWORD
    const mod2 = await fresh(path)
    const dec = mod2.AccessTokenEncryptor.decryptToJson(enc)
    dec.catch(() => {})
    await expect(dec).rejects.toThrow()
  })
})

describe('wakatime helper cipher chain', () => {
  const path = '../../../../modules/wakatime/app/src/AccessTokenEncryptorHelper.mjs'

  it('round-trips with the explicit WAKATIME password', async () => {
    setEnv({ WAKATIME_TOKEN_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'wt-secret' })
    expect(await mod.AccessTokenEncryptor.decryptToJson(enc)).toEqual({ token: 'wt-secret' })
  })

  it('falls back to the shared TOKEN_CIPHER_PASSWORD', async () => {
    setEnv({ TOKEN_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'wt-shared' })
    expect(await mod.AccessTokenEncryptor.decryptToJson(enc)).toEqual({ token: 'wt-shared' })
  })
})

describe('mendeley per-provider cipher wiring', () => {
  const path = '../../../../modules/mendeley/app/src/AccessTokenEncryptorHelper.mjs'

  it('round-trips with the provider env password', async () => {
    setEnv({ MENDELEY_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.AccessTokenEncryptor.encryptJson({ token: 'md-secret' })
    expect(await mod.AccessTokenEncryptor.decryptToJson(enc)).toEqual({ token: 'md-secret' })
  })

  it('keeps providers isolated (tokens of one provider are unreadable with another key)', async () => {
    setEnv({ MENDELEY_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.createAccessTokenEncryptor('mendeley').encryptJson({ token: 'iso' })
    // a different provider's key must not read it
    setEnv({ OTHERPROVIDER_CIPHER_PASSWORD: PW2 })
    const other = mod.createAccessTokenEncryptor('otherprovider')
    const dec = other.decryptToJson(enc)
    dec.catch(() => {})
    await expect(dec).rejects.toThrow()
  })
})

describe('webdav cipher wiring', () => {
  const path = '../../../../modules/webdav/app/src/WebdavTokenEncryption.mjs'
  let tmpFile

  afterEach(async () => {
    const fs = await import('node:fs/promises')
    try {
      await fs.rm(tmpFile, { force: true })
    } catch {
      // ignore
    }
  })

  it('round-trips credentials with the env password', async () => {
    setEnv({ WEBDAV_TOKEN_CIPHER_PASSWORD: PW })
    const mod = await fresh(path)
    const enc = await mod.encrypt({ user: 'u', pass: 'p' })
    expect(await mod.decrypt(enc)).toEqual({ user: 'u', pass: 'p' })
  })

  it('falls back to a generated key file and reuses it across restarts', async () => {
    const fs = await import('node:fs/promises')
    tmpFile = `/tmp/webdav-cipher-test-${process.pid}.json`
    await fs.rm(tmpFile, { force: true })
    setEnv({ WEBDAV_TOKEN_CIPHER_FILE: tmpFile })
    const mod = await fresh(path)
    const enc = await mod.encrypt({ user: 'u', pass: 'p' })
    expect(await mod.decrypt(enc)).toEqual({ user: 'u', pass: 'p' })
    // "restart": fresh module instance reads the persisted key file
    const mod2 = await fresh(path)
    expect(await mod2.decrypt(enc)).toEqual({ user: 'u', pass: 'p' })
  })

  it('decrypts documents encrypted under the PREVIOUS rotation label', async () => {
    setEnv({
      WEBDAV_TOKEN_CIPHER_PASSWORD: PW,
      WEBDAV_TOKEN_CIPHER_LABEL: '2024.1-v3',
    })
    const old = await fresh(path)
    const encOld = await old.encrypt({ user: 'u', pass: 'p' })

    setEnv({
      WEBDAV_TOKEN_CIPHER_PASSWORD: PW2,
      WEBDAV_TOKEN_CIPHER_LABEL: '2026.6-v3',
      WEBDAV_TOKEN_CIPHER_PREVIOUS_LABEL: '2024.1-v3',
      WEBDAV_TOKEN_CIPHER_PREVIOUS_PASSWORD: PW,
    })
    const rotated = await fresh(path)
    expect(await rotated.decrypt(encOld)).toEqual({ user: 'u', pass: 'p' })
    // new documents use the NEW label
    const encNew = await rotated.encrypt({ user: 'u', pass: 'p' })
    expect(encNew).not.toBe(encOld)
    expect(await rotated.decrypt(encNew)).toEqual({ user: 'u', pass: 'p' })
  })

  it('refuses a PREVIOUS label equal to the active label', async () => {
    setEnv({
      WEBDAV_TOKEN_CIPHER_PASSWORD: PW,
      WEBDAV_TOKEN_CIPHER_LABEL: 'dup-v3',
      WEBDAV_TOKEN_CIPHER_PREVIOUS_LABEL: 'dup-v3',
      WEBDAV_TOKEN_CIPHER_PREVIOUS_PASSWORD: PW2,
    })
    const mod = await fresh(path)
    const enc = mod.encrypt({ user: 'u' })
    enc.catch(() => {})
    await expect(enc).rejects.toThrow()
  })
})
