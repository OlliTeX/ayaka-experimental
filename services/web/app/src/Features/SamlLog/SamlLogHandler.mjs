import { SamlLog } from '../../models/SamlLog.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import logger from '@overleaf/logger'
import loggerSerializers from '@overleaf/logger/serializers.js'
import { callbackify } from 'node:util'
import Settings from '@overleaf/settings'
import Modules from '../../infrastructure/Modules.mjs'
import {
  z,
  parseReq,
  getRawReqInput,
} from '../../infrastructure/Validation.mjs'
import _ from 'lodash'

const ALLOWED_PATHS = Settings.saml?.logAllowList || [
  '/saml/',
  '/subscription/',
]

// Pick the value at a dotted path. A path through an array applies to every
// element (`errors.name` picks `name` from each item of `errors`); elements
// without the key become `{}` so that separate paths merge by index.
function pickByPath(source, segments) {
  if (segments.length === 0) return { found: true, value: source }
  if (Array.isArray(source)) {
    const picked = source.map(item => pickByPath(item, segments))
    if (!picked.some(({ found }) => found)) return { found: false }
    return {
      found: true,
      value: picked.map(({ found, value }) => (found ? value : {})),
    }
  }
  const [key, ...rest] = segments
  if (source && typeof source === 'object' && Object.hasOwn(source, key)) {
    const { found, value } = pickByPath(source[key], rest)
    if (found) return { found: true, value: { [key]: value } }
  }
  return { found: false }
}

function samlSessionForLog(samlSession, keys = []) {
  if (!samlSession || typeof samlSession !== 'object') return samlSession
  const result = keys.reduce((acc, path) => {
    const { found, value } = pickByPath(samlSession, path.split('.'))
    return found ? _.merge(acc, value) : acc
  }, {})
  return result
}

const samlLogBodySchema = z.object({
  body: z.object({
    email: z.string().optional(),
    SAMLResponse: z.string().optional(),
  }),
})

async function log(req, data, samlAssertion) {
  let providerId, sessionId

  data = data || {}

  try {
    const { path } = req
    // audit log stores the full raw query verbatim; not read by field name
    // here (case 1: verbatim forwarding)
    const { query } = getRawReqInput(req)
    if (!ALLOWED_PATHS.some(allowedPath => path.startsWith(allowedPath))) {
      return
    }

    const { saml } = req.session
    const userId = SessionManager.getLoggedInUserId(req.session)

    providerId = (req.session.saml?.providerId || '').toString()
    sessionId = (req.sessionID || '').toString().substr(0, 8)

    const samlLog = new SamlLog()
    samlLog.providerId = providerId
    samlLog.sessionId = sessionId
    samlLog.path = path
    samlLog.userId = userId
    data.query = query
    // modules list the secrets they keep in the session's saml data
    let keysForLog
    try {
      keysForLog = (
        await Modules.promises.hooks.fire('getSamlSessionKeysForLog')
      ).flat()
    } catch (err) {
      // without the list of secrets the session can't be redacted, so leave
      // it out of the log rather than risk writing a secret
      logger.error(
        { err, providerId },
        'SamlLog could not get session secret keys'
      )
    }
    delete data.samlSession
    if (keysForLog) {
      data.samlSession = samlSessionForLog(saml, keysForLog)

      if (data.samlSessionOld) {
        data.samlSessionOld = samlSessionForLog(data.samlSessionOld, keysForLog)
      }
    } else {
      delete data.samlSessionOld
    }

    if (data.error instanceof Error) {
      const errSerialized = loggerSerializers.err(data.error)
      if (data.error.tryAgain) {
        errSerialized.tryAgain = data.error.tryAgain
      }
      req.logger.addFields({ providerId, sessionId, userId })
      data.error = errSerialized
    }

    if (samlAssertion) {
      const samlAssertionForLog = {
        assertionXml: samlAssertion.getAssertionXml(),
        responseXml: samlAssertion.getSamlResponseXml(),
        assertionJsonExtended: req.user_info,
      }
      samlLog.samlAssertion = JSON.stringify(samlAssertionForLog)
    }

    if (data.error) {
      const { body } = parseReq(req, samlLogBodySchema, { logOnly: true })
      data.body = {}
      if (body.email) {
        data.body.email = body.email
      }
      if (body.SAMLResponse) {
        data.body.SAMLResponse = body.SAMLResponse
      }
    }

    try {
      samlLog.jsonData = JSON.stringify(data)
    } catch (err) {
      // log but continue on data errors
      logger.error(
        { err, sessionId, providerId },
        'SamlLog JSON.stringify Error'
      )
    }
    await samlLog.save()
  } catch (err) {
    logger.error({ err, sessionId, providerId }, 'SamlLog Error')
  }
}

const SamlLogHandler = {
  log: callbackify(log),
  promises: {
    log,
  },
}

export default SamlLogHandler
