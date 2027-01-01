import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const SETTINGS_PATH = require.resolve('../../../../config/settings.defaults.js')
const keys = [
  'DISABLE_RATE_LIMITS',
  'ENABLE_MANAGED_GROUP_SUBSCRIPTION_LAPSING',
]

describe('rate and subscription settings', function () {
  let originalEnv

  beforeEach(function () {
    originalEnv = {}
    for (const key of keys) {
      originalEnv[key] = process.env[key]
      delete process.env[key]
    }
    delete require.cache[SETTINGS_PATH]
  })

  afterEach(function () {
    for (const key of keys) {
      if (originalEnv[key] === undefined) {
        delete process.env[key]
      } else {
        process.env[key] = originalEnv[key]
      }
    }
    delete require.cache[SETTINGS_PATH]
  })

  it('defaults rate limiting and managed subscription lapsing controls off', function () {
    const settings = require(SETTINGS_PATH)

    expect(settings.disableRateLimits).to.equal(false)
    expect(settings.enableManagedGroupSubscriptionLapsing).to.equal(false)
  })

  it('reads both controls from the environment', function () {
    process.env.DISABLE_RATE_LIMITS = 'true'
    process.env.ENABLE_MANAGED_GROUP_SUBSCRIPTION_LAPSING = 'true'
    delete require.cache[SETTINGS_PATH]

    const settings = require(SETTINGS_PATH)

    expect(settings.disableRateLimits).to.equal(true)
    expect(settings.enableManagedGroupSubscriptionLapsing).to.equal(true)
  })
})
