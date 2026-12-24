// @ts-check
import { setTimeout } from 'node:timers/promises'
import logger from '@overleaf/logger'
import * as redis from '../lib/redis.ts'
import { scanRedisCluster } from '../lib/scan.ts'
import { expireProject } from '../lib/chunk_store/redis.ts'
import persistBuffer from '../lib/persist_buffer.ts'
import knex from '../lib/knex.ts'
import { client } from '../lib/mongodb.ts'
import { loadGlobalBlobs } from '../lib/blob_store/index.ts'

async function gracefulShutdown(code = process.exitCode) {
  await knex.destroy()
  await client.close()
  await redis.disconnect()
  await setTimeout(1_000)
  process.exit(code)
}

/**
 * @param {string} projectId
 */
async function expireProjectAction(projectId) {
  // No claim here: flush ahead of the scheduled expiry time.
  return await expireProject(projectId)
}

/**
 * @param {string} projectId
 */
async function persistProjectAction(projectId) {
  // No claim here: flush ahead of the scheduled persist time.

  // Set limits to force us to persist all of the changes.
  const farFuture = new Date()
  farFuture.setTime(farFuture.getTime() + 7 * 24 * 3600 * 1000)
  const limits = {
    maxChanges: 0,
    minChangeTimestamp: farFuture,
    maxChangeTimestamp: farFuture,
    autoResync: true,
  }
  await persistBuffer(projectId, limits)
}

/**
 * @param {string} projectId
 */
async function processProject(projectId) {
  const expireStatus = await expireProjectAction(projectId)
  if (expireStatus !== 'not-persisted') return

  await persistProjectAction(projectId)
  try {
    await expireProjectAction(projectId)
  } catch {
    // It's fine to leave persisted changes behind. Reduce the noise.
  }
}

async function main() {
  await loadGlobalBlobs()

  const scanPattern = 'head:*'
  console.log(`Scanning Redis for keys matching "${scanPattern}"...`)

  let success = 0
  let failure = 0

  for await (const keysBatch of scanRedisCluster(
    redis.rclientHistory,
    scanPattern
  )) {
    for (const key of keysBatch) {
      const match = key.match(/^head:\{([a-f0-9]+)}$/)
      if (!match) {
        console.warn(`Skipping malformed key: ${key}`)
        continue
      }
      const projectId = match[1]
      try {
        await processProject(projectId)
      } catch (err) {
        logger.err({ projectId, err }, 'failed to process project')
        failure++
        continue
      }

      success++
      if (success % 10_000 === 0) {
        console.log(`Flushed ${success} projects.`)
      }
    }
  }

  console.log(`Finished flushing ${success} projects / ${failure} failures.`)
  if (failure > 0) {
    process.exitCode = 2
  }
}

try {
  await main()
} catch (err) {
  logger.err({ err }, 'unhandled error in main')
  process.exitCode = 1
} finally {
  await gracefulShutdown()
}
