import { verifyProjectWithErrorContext } from '../storage/lib/backupVerifier.ts'
import { promiseMapSettledWithLimit } from '@overleaf/promise-utils'
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import {
  getSampleProjectsCursor,
  getProjectsCreatedInDateRangeCursor,
  getProjectsUpdatedInDateRangeCursor,
} from './ProjectSampler.ts'
import OError from '@overleaf/o-error'
import { setTimeout } from 'node:timers/promises'
import type { EventEmitter } from 'node:events'
import type { VerificationJobStatus } from './types.d.ts'

const MS_PER_30_DAYS = 30 * 24 * 60 * 60 * 1000

const failureCounter = new metrics.prom.Counter({
  name: 'backup_project_verification_failed',
  help: 'Number of projects that failed verification',
  labelNames: ['name'],
})

const successCounter = new metrics.prom.Counter({
  name: 'backup_project_verification_succeeded',
  help: 'Number of projects that succeeded verification',
})

let WRITE_METRICS = false

/**
 * Allows writing metrics to be enabled or disabled.
 */
export function setWriteMetrics(writeMetrics: boolean) {
  WRITE_METRICS = writeMetrics
}

function handleVerificationError(error: unknown, historyId: string) {
  const name = error instanceof Error ? error.name : 'UnknownError'
  logger.error({ historyId, error, name }, 'error verifying project backup')

  WRITE_METRICS && failureCounter.inc({ name })

  return name
}

function splitJobs(
  startDate: Date,
  endDate: Date,
  interval: number
): VerificationJobSpecification[] {
  const jobs: VerificationJobSpecification[] = []
  while (startDate < endDate) {
    const nextStart = new Date(
      Math.min(startDate.getTime() + interval, endDate.getTime())
    )
    jobs.push({ startDate, endDate: nextStart })
    startDate = nextStart
  }
  return jobs
}

/**
 * @param delay - Allows a delay between each verification
 */
async function verifyProjectsFromCursor(
  historyIdCursor: AsyncIterable<string>,
  eventEmitter?: EventEmitter,
  delay: number = 0
): Promise<{
  verified: number
  total: number
  errorTypes: string[]
  hasFailure: boolean
}> {
  const errorTypes: string[] = []
  let verified = 0
  let total = 0
  let receivedShutdownSignal = false
  if (eventEmitter) {
    eventEmitter.once('shutdown', () => {
      receivedShutdownSignal = true
    })
  }
  for await (const historyId of historyIdCursor) {
    if (receivedShutdownSignal) {
      break
    }
    total++
    try {
      await verifyProjectWithErrorContext(historyId)
      logger.debug({ historyId }, 'verified project backup successfully')
      WRITE_METRICS && successCounter.inc()
      verified++
    } catch (error) {
      const errorType = handleVerificationError(error, historyId)
      errorTypes.push(errorType)
    }
    if (delay > 0) {
      await setTimeout(delay)
    }
  }
  return {
    verified,
    total,
    errorTypes,
    hasFailure: errorTypes.length > 0,
  }
}

export async function verifyRandomProjectSample(
  nProjectsToSample: number,
  signal?: EventEmitter,
  delay: number = 0
): Promise<VerificationJobStatus> {
  const historyIds = await getSampleProjectsCursor(nProjectsToSample)
  return await verifyProjectsFromCursor(historyIds, signal, delay)
}

/**
 * Samples projects with history IDs between the specified dates and verifies them.
 */
async function verifyRange(
  startDate: Date,
  endDate: Date,
  projectsPerRange: number,
  signal?: EventEmitter
): Promise<VerificationJobStatus> {
  logger.info({ startDate, endDate }, 'verifying range')

  const results = await verifyProjectsFromCursor(
    getProjectsCreatedInDateRangeCursor(startDate, endDate, projectsPerRange),
    signal
  )

  if (results.total === 0) {
    logger.debug(
      { start: startDate, end: endDate },
      'No projects found in range'
    )
  }

  const jobStatus = {
    ...results,
    startDate,
    endDate,
  }

  logger.debug(
    { ...jobStatus, errorTypes: Array.from(new Set(jobStatus.errorTypes)) },
    'Verified range'
  )
  return jobStatus
}

type VerificationJobSpecification = {
  startDate: Date
  endDate: Date
}

type VerifyDateRangeOptions = {
  startDate: Date
  endDate: Date
  interval?: number
  projectsPerRange?: number
  concurrency?: number
  signal?: EventEmitter
}

export async function verifyProjectsCreatedInDateRange({
  concurrency = 0,
  projectsPerRange = 10,
  startDate,
  endDate,
  interval = MS_PER_30_DAYS,
  signal,
}: VerifyDateRangeOptions): Promise<VerificationJobStatus> {
  const jobs = splitJobs(startDate, endDate, interval)
  if (jobs.length === 0) {
    throw new OError('Time range could not be split into jobs', {
      start: startDate,
      end: endDate,
      interval,
    })
  }
  const settlements = await promiseMapSettledWithLimit(
    concurrency,
    jobs,
    ({ startDate, endDate }) =>
      verifyRange(startDate, endDate, projectsPerRange, signal)
  )
  return settlements.reduce<VerificationJobStatus>(
    (acc, settlement) => {
      if (settlement.status !== 'rejected') {
        if (settlement.value.hasFailure) {
          acc.hasFailure = true
        }
        acc.total += settlement.value.total
        acc.verified += settlement.value.verified
        acc.errorTypes = acc.errorTypes.concat(settlement.value.errorTypes)
      } else {
        logger.error({ ...settlement.reason }, 'Error processing range')
      }
      return acc
    },
    {
      startDate,
      endDate,
      verified: 0,
      total: 0,
      hasFailure: false,
      errorTypes: [],
    }
  )
}

/**
 * Verifies that projects that have recently gone out of RPO have been updated.
 */
export async function verifyProjectsUpdatedInDateRange(
  startDate: Date,
  endDate: Date,
  nProjects: number,
  signal?: EventEmitter
): Promise<VerificationJobStatus> {
  logger.debug(
    { startDate, endDate, nProjects },
    'Sampling projects updated in date range'
  )
  const results = await verifyProjectsFromCursor(
    getProjectsUpdatedInDateRangeCursor(startDate, endDate, nProjects),
    signal
  )

  if (results.total === 0) {
    logger.debug(
      { start: startDate, end: endDate },
      'No projects updated recently'
    )
  }

  const jobStatus = {
    ...results,
    startDate,
    endDate,
  }

  logger.debug(
    { ...jobStatus, errorTypes: Array.from(new Set(jobStatus.errorTypes)) },
    'Verified recently updated projects'
  )
  return jobStatus
}

export function loopRandomProjects(signal: EventEmitter): void {
  let shutdown = false
  signal.on('shutdown', function () {
    shutdown = true
  })
  async function loop() {
    do {
      try {
        const result = await verifyRandomProjectSample(100, signal, 2_000)
        logger.debug({ result }, 'verified random project sample')
      } catch (error) {
        logger.error({ error }, 'error verifying random project sample')
      }
      // eslint-disable-next-line no-unmodified-loop-condition
    } while (!shutdown)
  }
  loop()
}
