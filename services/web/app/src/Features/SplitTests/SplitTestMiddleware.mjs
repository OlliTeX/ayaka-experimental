import SplitTestHandler from './SplitTestHandler.mjs'
import { expressify } from '@overleaf/promise-utils'
import Errors from '../Errors/Errors.js'

/**
 * @param {string} splitTestName
 * @param {string} [enabledVariant]
 * @param {object} [options]
 * @param {boolean} [options.includeReferer] Apply the split test overrides of the page that sent the request
 */
function ensureSplitTestEnabledForUser(
  splitTestName,
  enabledVariant = 'enabled',
  { includeReferer = false } = {}
) {
  return expressify(async function (req, res, next) {
    const { variant } = await SplitTestHandler.promises.getAssignment(
      req,
      res,
      splitTestName,
      { includeReferer }
    )
    if (variant !== enabledVariant) {
      throw new Errors.ForbiddenError({
        message: 'missing split test access',
        info: {
          splitTestName,
          variant,
          enabledVariant,
        },
      })
    }
    next()
  })
}

export default {
  ensureSplitTestEnabledForUser,
}
