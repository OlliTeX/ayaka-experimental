import Queue from 'bull'
import Settings from '@overleaf/settings'
import {
  addConnectionDrainer,
  addOptionalCleanupHandlerBeforeStoppingTraffic,
  addRequiredCleanupHandlerBeforeDrainingConnections,
} from './GracefulShutdown.mjs'

/**
 * Whether this process runs jobs, as opposed to only adding them.
 *
 * @return {boolean}
 */
export function isQueueProcessingEnabled() {
  return process.env.QUEUE_PROCESSING_ENABLED === 'true'
}

/**
 * Builds a queue and schedules its disconnect from redis.
 *
 * @param {string} queueName
 * @param {import('bull').QueueOptions} [options] - `redis` defaults to the
 *   queues redis where there is one, and to the web redis everywhere else.
 * @return {import('bull').Queue}
 */
export function createQueue(queueName, { redis, ...queueOptions } = {}) {
  const queue = new Queue(queueName, {
    redis: redis ?? Settings.redis.queues ?? Settings.redis.web,
    ...queueOptions,
  })

  addConnectionDrainer(`bull queue ${queueName}`, async () => {
    await queue.disconnect()
  })

  return queue
}

/**
 * Lets the jobs a worker has in hand finish before its connections go.
 *
 * @param {import('bull').Queue} queue
 */
export function registerQueueCleanup(queue) {
  const label = `bull queue ${queue.name}`

  // Stop accepting new jobs.
  addOptionalCleanupHandlerBeforeStoppingTraffic(label, async () => {
    const justThisWorker = true
    await queue.pause(justThisWorker)
  })

  // Wait for all jobs to process before shutting down connections.
  addRequiredCleanupHandlerBeforeDrainingConnections(label, async () => {
    await queue.close()
  })

  // Disconnect from redis is scheduled in createQueue.
}
