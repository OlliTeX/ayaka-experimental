import Queue, { type Job, type QueueOptions } from 'bull'
import logger from '@overleaf/logger'
import { z, zz } from '@overleaf/validation-tools'

/**
 * The `project-references` queue, on the queues Redis: requests for web to
 * bring a project's references index in line with its bib files.
 *
 * Requests coalesce: the job id is the project id, so an add is dropped while a
 * job for that project is waiting, and the single run that follows covers every
 * request that asked for it. An add is dropped while a job is *running* too,
 * which would lose a request, and a dirty marker closes that: the producer sets
 * it with every request, the consumer clears it before a run reads anything,
 * and a marker set again by the time the run finishes is a request that run
 * may not have covered, so the consumer queues a follow-up.
 */
const QUEUE_NAME = 'project-references'

/**
 * What asked for a run. Labels the consumer's metrics, so keep the set small.
 * The consumer rejects a job with a label it doesn't know, so it must be
 * deployed with a new label before any producer sends it.
 */
const TRIGGERS = [
  'script',
  'followup',
  'structure',
  'open',
  'edit',
  'history',
] as const

export type ProjectReferencesTrigger = (typeof TRIGGERS)[number]

const jobSchema = z.object({
  projectId: zz.objectId(),
  trigger: z.enum(TRIGGERS),
})

export type ProjectReferencesJob = z.infer<typeof jobSchema>

/**
 * How long a job waits before it runs. Edits arrive in bursts, and an add for a
 * project that is already waiting is dropped, so the delay is what turns a
 * burst into a single run.
 */
const DELAY_MS = 10_000

/** How long a run gets before a bib file it cannot get through is given up on. */
const JOB_TIMEOUT_MS = 5 * 60 * 1000

/**
 * How long a request outlives the process that made it. Only reached by a
 * project that is never indexed again, so this is about not leaking keys
 * rather than about the request expiring.
 */
const DIRTY_MARKER_TTL_SECONDS = 24 * 60 * 60

/**
 * The project id is bracketed so that a sharded Redis keeps the marker with the
 * rest of the project's keys.
 */
function dirtyMarkerKey(projectId: string): string {
  return `projectReferencesDirty:{${projectId}}`
}

/**
 * The marker goes through the queue's own client, so that it lives in the same
 * Redis as the jobs and losing one loses the other with it.
 */
async function queueIndex(
  queue: Queue.Queue,
  projectId: string,
  trigger: ProjectReferencesTrigger
): Promise<void> {
  await queue.client.set(
    dirtyMarkerKey(projectId),
    '1',
    'EX',
    DIRTY_MARKER_TTL_SECONDS
  )
  await queue.add(
    { projectId, trigger },
    {
      jobId: projectId,
      delay: DELAY_MS,
      // An add is dropped for as long as a job with that id exists in Redis,
      // so a job that outlived its run would block every later request for
      // that project: nothing is kept, whichever way it ended.
      removeOnComplete: true,
      removeOnFail: true,
      attempts: 3,
      backoff: { type: 'exponential', delay: 3000 },
      timeout: JOB_TIMEOUT_MS,
    }
  )
}

export type ProjectReferencesQueueProducerOptions = {
  /** The queues Redis. */
  redis: QueueOptions['redis']
}

/** Asks for projects' references indexes to be brought in line. */
export class ProjectReferencesQueueProducer {
  readonly #queue: Queue.Queue

  constructor({ redis }: ProjectReferencesQueueProducerOptions) {
    this.#queue = new Queue(QUEUE_NAME, { redis })
  }

  async queueIndex(
    projectId: string,
    trigger: ProjectReferencesTrigger
  ): Promise<void> {
    await queueIndex(this.#queue, projectId, trigger)
  }

  async close(): Promise<void> {
    await this.#queue.close()
  }
}

export type ProjectReferencesQueueConsumerOptions = {
  /** The queues Redis. */
  redis: QueueOptions['redis']
  /** How many jobs this process runs at once. */
  concurrency?: number
  /** Brings the project's index in line. A throw fails the attempt. */
  handler: (job: ProjectReferencesJob) => Promise<void>
}

/** Runs the queue's jobs, and queues the follow-ups they call for. */
export class ProjectReferencesQueueConsumer {
  readonly #queue: Queue.Queue
  readonly #concurrency: number
  readonly #handler: (job: ProjectReferencesJob) => Promise<void>
  readonly #pendingFollowUps = new Set<Promise<void>>()

  constructor({
    redis,
    concurrency = 1,
    handler,
  }: ProjectReferencesQueueConsumerOptions) {
    this.#queue = new Queue(QUEUE_NAME, { redis })
    this.#concurrency = concurrency
    this.#handler = handler
  }

  start(): void {
    this.#queue
      .process(this.#concurrency, job => this.#run(job))
      .catch(err =>
        logger.error({ err }, 'project references index worker failed to start')
      )

    // Bull's job events are local: they only fire in the process that ran the
    // job, so both of these belong to the consumer.
    this.#queue.on('completed', job => {
      // Tracked in the synchronous part of the listener, so that a pause or
      // close starting after the emit already waits for it.
      const followUp = this.#queueFollowUp(job).finally(() => {
        this.#pendingFollowUps.delete(followUp)
      })
      this.#pendingFollowUps.add(followUp)
    })
    this.#queue.on('failed', (job, err) => {
      // Nothing is kept of a failed job, so this is the only account of it left.
      logger.warn(
        { err, projectId: job.id, attempt: job.attemptsMade },
        'project references index attempt failed'
      )
    })
  }

  /**
   * Stops this process taking new jobs, and waits for the jobs it has in hand
   * and their follow-ups.
   */
  async pause(): Promise<void> {
    const justThisWorker = true
    await this.#queue.pause(justThisWorker)
    await Promise.all(this.#pendingFollowUps)
  }

  async close(): Promise<void> {
    await this.pause()
    await this.#queue.close()
  }

  async #run(job: Job): Promise<void> {
    const data = jobSchema.parse(job.data)
    await this.#queue.client.del(dirtyMarkerKey(data.projectId))
    await this.#handler(data)
  }

  /**
   * Has to happen once the job has completed rather than at the end of the
   * handler: an add for a job id is dropped for as long as that job's key
   * exists in Redis, and the key only goes once the handler has resolved.
   */
  async #queueFollowUp(job: Job): Promise<void> {
    let projectId
    try {
      ;({ projectId } = jobSchema.parse(job.data))
      if (await this.#queue.client.exists(dirtyMarkerKey(projectId))) {
        await queueIndex(this.#queue, projectId, 'followup')
      }
    } catch (err) {
      // A lost follow-up costs the project a stale index until something
      // touches it again, which the next run repairs.
      logger.warn(
        { err, projectId },
        'failed to queue follow-up project references index'
      )
    }
  }
}
