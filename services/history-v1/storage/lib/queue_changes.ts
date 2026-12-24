import * as redisBackend from './chunk_store/redis.ts'
import type { QueueChangesOptions } from './chunk_store/redis.ts'
import { BlobStore } from './blob_store/index.ts'
import * as chunkStore from './chunk_store/index.ts'
import * as core from '@overleaf/editor-core'
const Chunk = core.Chunk

/**
 * Queues an incoming set of changes after validating them against the current snapshot.
 *
 * endVersion is the expected version of the project before these changes are
 * applied, used for optimistic concurrency control. Resolves with the status
 * returned by `redisBackend.queueChanges`.
 *
 * @throws {Chunk.ConflictingEndVersion} If the provided `endVersion` does not match the
 *                                       current version of the project.
 */
async function queueChanges(
  projectId: string,
  changesToQueue: core.Change[],
  endVersion: number,
  opts?: QueueChangesOptions
): Promise<'ok' | 'ignore'> {
  const result = await redisBackend.getHeadSnapshot(projectId)
  let currentSnapshot = null
  let currentVersion = null
  if (result) {
    // If we have a snapshot in redis, we can use it to check the current state
    // of the project and apply changes to it.
    currentSnapshot = result.snapshot
    currentVersion = result.version
  } else {
    // Otherwise, load the latest chunk from the chunk store.
    const latestChunk = await chunkStore.loadLatest(projectId, {
      persistedOnly: true,
    })
    // Throw an error if no latest chunk is found, indicating the project has not been initialised.
    if (!latestChunk) {
      throw new Chunk.NotFoundError(projectId)
    }
    currentSnapshot = latestChunk.getSnapshot()
    currentSnapshot.applyAll(latestChunk.getChanges())
    currentVersion = latestChunk.getEndVersion()
  }

  // Ensure the endVersion matches the current version of the project.
  if (endVersion !== currentVersion) {
    throw new Chunk.ConflictingEndVersion(endVersion, currentVersion)
  }

  // Compute the new hollow snapshot to be saved to redis.
  const hollowSnapshot = currentSnapshot
  const blobStore = new BlobStore(projectId)
  await hollowSnapshot.loadFiles('hollow', blobStore)
  // Clone the changes to avoid modifying the original ones when computing the hollow snapshot.
  const hollowChanges = changesToQueue.map(change => change.clone())
  for (const change of hollowChanges) {
    await change.loadFiles('hollow', blobStore)
  }
  hollowSnapshot.applyAll(hollowChanges, { strict: true })
  const baseVersion = currentVersion
  const status = await redisBackend.queueChanges(
    projectId,
    hollowSnapshot,
    baseVersion,
    changesToQueue,
    opts
  )
  return status
}

export default queueChanges
