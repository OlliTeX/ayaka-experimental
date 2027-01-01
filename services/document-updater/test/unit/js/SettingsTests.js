const { expect } = require('chai')

const SETTINGS_PATH = require.resolve('../../../config/settings.defaults.js')
const ENV_KEYS = [
  'QUEUES_REDIS_HOST',
  'QUEUES_REDIS_PORT',
  'QUEUES_REDIS_PASSWORD',
  'PROJECT_REFERENCES_INDEX_ENABLED',
]

describe('settings.defaults', function () {
  let originalEnv

  beforeEach(function () {
    originalEnv = {}
    for (const key of ENV_KEYS) {
      originalEnv[key] = process.env[key]
      delete process.env[key]
    }
    delete require.cache[SETTINGS_PATH]
  })

  afterEach(function () {
    for (const key of ENV_KEYS) {
      if (originalEnv[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = originalEnv[key]
      }
    }
    delete require.cache[SETTINGS_PATH]
  })

  it('provides queue Redis defaults and disables the index by default', function () {
    const settings = require(SETTINGS_PATH)

    expect(settings.redis.queues).to.deep.equal({
      host: '127.0.0.1',
      port: '6379',
      password: '',
    })
    expect(settings.projectReferencesIndexEnabled).to.equal(false)
  })

  it('reads queue Redis and index environment overrides', function () {
    process.env.QUEUES_REDIS_HOST = 'queue-redis'
    process.env.QUEUES_REDIS_PORT = '6380'
    process.env.QUEUES_REDIS_PASSWORD = 'queue-password'
    process.env.PROJECT_REFERENCES_INDEX_ENABLED = 'true'

    const settings = require(SETTINGS_PATH)

    expect(settings.redis.queues).to.deep.equal({
      host: 'queue-redis',
      port: '6380',
      password: 'queue-password',
    })
    expect(settings.projectReferencesIndexEnabled).to.equal(true)
  })
})
