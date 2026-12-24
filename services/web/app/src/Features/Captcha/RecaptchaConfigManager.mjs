import Settings from '@overleaf/settings'
import OError from '@overleaf/o-error'
import {
  RecaptchaConfig,
  RECAPTCHA_CONFIG_SINGLETON_ID,
} from '../../models/RecaptchaConfig.mjs'

const CACHE_TTL_MS = 60_000

const ACTIONS = ['login', 'passwordReset', 'register', 'addEmail']

let _cache = {
  /** @type {Record<string, boolean> | null} */
  value: null,
  expiresAt: 0,
}

function _getStaticDefaults() {
  return {
    login: !!Settings.recaptcha?.disabled?.login,
    passwordReset: !!Settings.recaptcha?.disabled?.passwordReset,
    register: !!Settings.recaptcha?.disabled?.register,
    addEmail: !!Settings.recaptcha?.disabled?.addEmail,
  }
}

async function getConfig() {
  if (_cache.value && Date.now() < _cache.expiresAt) {
    return _cache.value
  }

  try {
    const doc = await RecaptchaConfig.findById(
      RECAPTCHA_CONFIG_SINGLETON_ID
    ).exec()
    const defaults = _getStaticDefaults()

    if (doc?.disabled) {
      const merged = { ...defaults }
      for (const action of ACTIONS) {
        if (typeof doc.disabled[action] === 'boolean') {
          merged[action] = doc.disabled[action]
        }
      }
      _cache = { value: merged, expiresAt: Date.now() + CACHE_TTL_MS }
      return merged
    }

    _cache = { value: defaults, expiresAt: Date.now() + CACHE_TTL_MS }
    return defaults
  } catch (error) {
    throw OError.tag(error, 'Failed to get reCAPTCHA config')
  }
}

function getConfigSync() {
  if (_cache.value && Date.now() < _cache.expiresAt) {
    return _cache.value
  }
  return _getStaticDefaults()
}

async function updateConfig(disabled) {
  const update = {}
  for (const action of ACTIONS) {
    if (typeof disabled[action] === 'boolean') {
      update[`disabled.${action}`] = disabled[action]
    }
  }

  try {
    await RecaptchaConfig.findByIdAndUpdate(
      RECAPTCHA_CONFIG_SINGLETON_ID,
      { $set: update },
      { upsert: true }
    ).exec()
    _invalidateCache()
  } catch (error) {
    throw OError.tag(error, 'Failed to update reCAPTCHA config')
  }

  return getConfig()
}

async function isActionDisabled(action) {
  const config = await getConfig()
  return !!config[action]
}

function _invalidateCache() {
  _cache = { value: null, expiresAt: 0 }
}

export default {
  getConfig,
  getConfigSync,
  updateConfig,
  isActionDisabled,
  _invalidateCache,
}
