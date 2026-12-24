import Queue from 'bull'
import Settings from '@overleaf/settings'

// A second handle on the queue the app adds to, to see what it put there.
const queue = new Queue('project-references', { redis: Settings.redis.queue })

function dirtyMarkerKey(projectId) {
  return `projectReferencesDirty:{${projectId}}`
}

export async function clear(projectId) {
  const job = await queue.getJob(projectId)
  await job?.remove()
  await queue.client.del(dirtyMarkerKey(projectId))
}

/**
 * The job queued for the project, or null if none appears within a second. The
 * app queues without waiting, so the job can land after the response.
 */
export async function settledJob(projectId) {
  const deadline = Date.now() + 1000
  while (true) {
    const job = await queue.getJob(projectId)
    if (job || Date.now() > deadline) {
      return job
    }
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}
