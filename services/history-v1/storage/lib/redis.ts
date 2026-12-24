// @ts-check

import Settings from '@overleaf/settings'

import redis from '@overleaf/redis-wrapper'

const historyRedisOptions = Settings.redis.history
export const rclientHistory = redis.createClient(historyRedisOptions)

const lockRedisOptions = Settings.redis.history
export const rclientLock = redis.createClient(lockRedisOptions)

const pubsubRedisOptions = Settings.redis.pubsub
export const rclientPubsub = redis.createClient(pubsubRedisOptions)

export async function disconnect() {
  await Promise.all([
    rclientHistory.disconnect(),
    rclientLock.disconnect(),
    rclientPubsub.disconnect(),
  ])
}

export async function cleanupTestRedis() {
  await redis.cleanupTestRedis(rclientHistory)
}

export { redis }
