import logger from '@overleaf/logger'
import { JobNotFoundError, JobNotReadyError } from './chunk_store/errors.ts'
const BATCH_SIZE = 1000 // Default batch size for SCAN

type ScanNode = {
  scan(
    cursor: string,
    matchOption: 'MATCH',
    pattern: string,
    countOption: 'COUNT',
    count: number
  ): Promise<[string, string[]]>
}

/** A standalone ioredis client or a cluster, as created by @overleaf/redis-wrapper. */
export type ScannableRedisClient = ScanNode & {
  nodes?: (role: 'master') => ScanNode[]
  mget(keys: string[]): Promise<(string | null)[]>
}

/**
 * Asynchronously scans a Redis instance or cluster for keys matching a pattern.
 *
 * This function handles both standalone Redis instances and Redis clusters.
 * For clusters, it iterates over all master nodes. It yields keys in batches
 * as they are found by the SCAN command.
 *
 * pattern is matched against keys (e.g., 'user:*'); count is a hint for the SCAN count per iteration.
 */
export async function* scanRedisCluster(
  redisClient: ScannableRedisClient,
  pattern: string,
  count: number = BATCH_SIZE
): AsyncGenerator<string[], void, undefined> {
  const nodes = redisClient.nodes ? redisClient.nodes('master') : [redisClient]

  for (const node of nodes) {
    let cursor = '0'
    do {
      // redisClient from @overleaf/redis-wrapper uses ioredis style commands
      const [nextCursor, keys] = await node.scan(
        cursor,
        'MATCH',
        pattern,
        'COUNT',
        count
      )
      cursor = nextCursor
      if (keys.length > 0) {
        yield keys
      }
    } while (cursor !== '0')
  }
}

/**
 * Extracts the content within the first pair of curly braces {} from a string.
 * This is used to extract a user ID or project ID from a Redis key.
 */
export function extractKeyId(key: string): string | null {
  const match = key.match(/\{(.*?)\}/)
  if (match && match[1]) {
    return match[1]
  }
  return null
}

/**
 * Fetches timestamps for a list of project IDs based on a given key name.
 *
 * keyName is the base name for the Redis keys storing the timestamps (e.g., "expire-time", "persist-time").
 * Only due projects are returned.
 */
async function fetchOverdueProjects(
  projectIds: string[],
  rclient: ScannableRedisClient,
  keyName: string,
  currentTime: number
): Promise<Array<{ projectId: string; timestampValue: string }>> {
  if (!projectIds || projectIds.length === 0) {
    return []
  }
  const timestampKeys = projectIds.map(id => `${keyName}:{${id}}`)
  const timestamps = await rclient.mget(timestampKeys)

  const dueProjects: Array<{ projectId: string; timestampValue: string }> = []
  for (let i = 0; i < projectIds.length; i++) {
    const projectId = projectIds[i]
    const timestampValue = timestamps[i]

    if (timestampValue !== null) {
      const timestamp = parseInt(timestampValue, 10)
      if (!isNaN(timestamp) && currentTime > timestamp) {
        dueProjects.push({ projectId, timestampValue })
      }
    }
  }
  return dueProjects
}

/**
 * Scans Redis for keys matching a pattern derived from keyName, identifies items that are "due" based on a timestamp,
 * and performs a specified action on them.
 *
 * taskName is used in logging. keyName is the base name for the Redis keys (e.g., "expire-time", "persist-time");
 * the scan pattern is derived as `${keyName}:{*}`. With DRY_RUN, actions are logged without being performed.
 */
export async function scanAndProcessDueItems(
  rclient: ScannableRedisClient,
  taskName: string,
  keyName: string,
  actionFn: (projectId: string) => Promise<unknown>,
  DRY_RUN: boolean
): Promise<{ scannedKeyCount: number; processedKeyCount: number }> {
  let scannedKeyCount = 0
  let processedKeyCount = 0
  const START_TIME = Date.now()
  const logContext = { taskName, dryRun: DRY_RUN }

  const scanPattern = `${keyName}:{*}`

  if (DRY_RUN) {
    logger.info(logContext, `Starting ${taskName} scan in DRY RUN mode`)
  } else {
    logger.info(logContext, `Starting ${taskName} scan`)
  }

  for await (const keysBatch of scanRedisCluster(rclient, scanPattern)) {
    scannedKeyCount += keysBatch.length
    const projectIds = keysBatch
      .map(extractKeyId)
      .filter((id): id is string => id != null)

    if (projectIds.length === 0) {
      continue
    }

    const currentTime = Date.now()
    const overdueProjects = await fetchOverdueProjects(
      projectIds,
      rclient,
      keyName,
      currentTime
    )

    for (const project of overdueProjects) {
      const { projectId } = project
      if (DRY_RUN) {
        logger.info(
          { ...logContext, projectId },
          `[Dry Run] Would perform ${taskName} for project`
        )
      } else {
        try {
          await actionFn(projectId)
          logger.debug(
            { ...logContext, projectId },
            `Successfully performed ${taskName} for project`
          )
        } catch (err) {
          if (err instanceof JobNotReadyError) {
            // the project has been touched since the job was created
            logger.info(
              { ...logContext, projectId },
              `Job not ready for ${taskName} for project`
            )
          } else if (err instanceof JobNotFoundError) {
            // the project has been expired already by another worker
            logger.info(
              { ...logContext, projectId },
              `Job not found for ${taskName} for project`
            )
          } else {
            logger.error(
              { ...logContext, projectId, err },
              `Error performing ${taskName} for project`
            )
          }
          continue
        }
      }
      processedKeyCount++

      if (processedKeyCount % 1000 === 0 && processedKeyCount > 0) {
        logger.info(
          { ...logContext, scannedKeyCount, processedKeyCount },
          `${taskName} scan progress`
        )
      }
    }
  }

  logger.info(
    {
      ...logContext,
      scannedKeyCount,
      processedKeyCount,
      elapsedTimeInSeconds: Math.floor((Date.now() - START_TIME) / 1000),
    },
    `${taskName} scan complete`
  )
  return { scannedKeyCount, processedKeyCount }
}
