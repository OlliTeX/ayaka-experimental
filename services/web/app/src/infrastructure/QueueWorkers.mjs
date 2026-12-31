import Features from './Features.mjs'
import Queues from './Queues.mjs'
import UserPostRegistrationAnalyticsManager from '../Features/User/UserPostRegistrationAnalyticsManager.mjs'
import FeaturesUpdater from '../Features/Subscription/FeaturesUpdater.mjs'

import {
  isQueueProcessingEnabled,
  registerQueueCleanup,
} from './BullQueues.mjs'

import EmailHandler from '../Features/Email/EmailHandler.mjs'
import logger from '@overleaf/logger'
import OError from '@overleaf/o-error'
import Modules from './Modules.mjs'

/**
 * @typedef {{
 *   data: {queueName: string,name?: string,data?: any},
 * }} BullJob
 */

/**
 * @param {string} queueName
 * @param {(job: BullJob) => Promise<void>} handler
 * @param {object} [options]
 * @param {number} [options.concurrency] - jobs this process handles at once
 */
function registerQueue(queueName, handler, options = {}) {
  if (isQueueProcessingEnabled()) {
    const { concurrency = 1 } = options
    const queue = Queues.getQueue(queueName)
    queue.process(concurrency, handler)
    registerQueueCleanup(queue)
  }
}

function start() {
  if (!Features.hasFeature('saas')) {
    return
  }

  registerQueue('scheduled-jobs', async job => {
    const { queueName, name, data, options } = job.data
    const queue = Queues.getQueue(queueName)
    if (name) {
      await queue.add(name, data || {}, options || {})
    } else {
      await queue.add(data || {}, options || {})
    }
  })

  registerQueue('post-registration-analytics', async job => {
    const { userId } = job.data
    await UserPostRegistrationAnalyticsManager.postRegistrationAnalytics(userId)
  })

  // These jobs wait on mongo, and are slow enough to need more than one slot.
  registerQueue(
    'refresh-features',
    async job => {
      const { userId, reason } = job.data
      await FeaturesUpdater.promises.refreshFeatures(userId, reason)
    },
    { concurrency: 5 }
  )

  registerQueue('deferred-emails', async job => {
    const { emailType, opts } = job.data
    try {
      await EmailHandler.promises.sendEmail(emailType, opts)
    } catch (e) {
      const error = OError.tag(e, 'failed to send deferred email')
      logger.warn({ error, emailType }, error.message)
      throw error
    }
  })

  registerQueue('group-sso-reminder', async job => {
    const { userId, subscriptionId } = job.data
    try {
      await Modules.promises.hooks.fire(
        'sendGroupSSOReminder',
        userId,
        subscriptionId
      )
    } catch (e) {
      const error = OError.tag(
        e,
        'failed to send scheduled Group SSO account linking reminder'
      )
      logger.warn({ error, userId, subscriptionId }, error.message)
      throw error
    }
  })

  registerQueue('deferred-subscription-webhook-event', async job => {
    const { eventId, eventType, serviceId } = job.data
    try {
      await Modules.promises.hooks.fire(
        'handleDeferredSubscriptionWebhookEvent',
        job.data
      )
    } catch (e) {
      const error = OError.tag(
        e,
        'failed to handle deferred subscription webhook event'
      )
      logger.warn({ error, eventId, eventType, serviceId }, error.message)
      throw error
    }
  })

  registerQueue(
    'project-notification',
    async job => {
      const { projectId, timestamp } = job.data
      try {
        await Modules.promises.hooks.fire('projectModified', {
          projectId,
          timestamp,
        })
      } catch (e) {
        const error = OError.tag(e, 'failed to process project notification')
        logger.warn({ error, projectId }, error.message)
        throw error
      }
    },
    { concurrency: 5 }
  )
}

export default { start, registerQueue }
