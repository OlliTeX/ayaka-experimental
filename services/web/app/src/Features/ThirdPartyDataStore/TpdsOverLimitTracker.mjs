import logger from '@overleaf/logger'
import RedisWrapper from '../../infrastructure/RedisWrapper.mjs'

const rclient = RedisWrapper.client('tpds')

// How long a project stays marked over the limit before it is re-checked.
const OVER_LIMIT_TTL_SECONDS = 3 * 60

function overLimitKey(projectId) {
  return `tpds:over-limit:{${projectId}}`
}

// Fails open: a Redis error falls through to the full update path.
async function isProjectOverLimit(projectId) {
  try {
    return (await rclient.exists(overLimitKey(projectId))) === 1
  } catch (err) {
    logger.warn({ err, projectId }, 'failed to read tpds over-limit marker')
    return false
  }
}

async function markProjectOverLimit(projectId) {
  try {
    await rclient.set(
      overLimitKey(projectId),
      '1',
      'EX',
      OVER_LIMIT_TTL_SECONDS
    )
  } catch (err) {
    logger.warn({ err, projectId }, 'failed to set tpds over-limit marker')
  }
}

async function clearProjectOverLimit(projectId) {
  try {
    await rclient.del(overLimitKey(projectId))
  } catch (err) {
    logger.warn({ err, projectId }, 'failed to clear tpds over-limit marker')
  }
}

export default {
  OVER_LIMIT_TTL_SECONDS,
  isProjectOverLimit,
  markProjectOverLimit,
  clearProjectOverLimit,
}
