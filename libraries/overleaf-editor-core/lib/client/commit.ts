import OError from '@overleaf/o-error'
import { Change } from '../../index.ts'
import type { Operation, Origin, Snapshot } from '../../index.ts'
import type { HistoryV1Client } from './client.ts'
import {
  CommitDeadlineError,
  CommitRejectedError,
  TooManyCommitAttemptsError,
} from './errors.ts'
import { MAX_COMMIT_ATTEMPTS } from './limits.ts'

export type CommitBuildResult = {
  operations: Operation[]
  status: 'applied' | 'noop'
}

/**
 * Builds the change against `snapshot`, which already has the changes that
 * landed since the previous attempt applied.
 */
export type CommitBuild<BlobStore> = (args: {
  snapshot: Snapshot
  changes: Change[]
  blobStore: BlobStore
}) => Promise<CommitBuildResult>

export type CommitOptions = {
  historyId: string
  /** the mongo project id, which history announces the change to editors on */
  projectId: string
  /** history's tree at `version`; advanced in place as other changes land */
  snapshot: Snapshot
  version: number
  origin: Origin
  authors: string[]
  /** called each time someone else's changes force a rebuild */
  onConflict?: () => void
  /** how long one send may take */
  attemptTimeoutMs: number
  maxAttempts?: number
  /**
   * checked before each build and send, and cuts a send short; a running build
   * and the read after a 422 still finish
   */
  deadline?: Date
}

export type CommitResult = {
  status: 'applied' | 'noop'
  /** the version history is at after the change, or as found for a noop */
  version: number
}

/**
 * Commit the change `build` makes. history-v1 only takes a change at the
 * version it names, so after a 422 this reads back what landed: someone else's
 * changes mean a rebuild on top of them, and nothing means history refused it.
 *
 * @throws {CommitRejectedError} history refused the change
 * @throws {TooManyCommitAttemptsError} others' changes landed first on every
 *   attempt
 * @throws the error of a send whose outcome is unknown: no answer, a 5xx, or
 *   cut short by the deadline
 * @throws {CommitDeadlineError} the deadline passed before a build or a send
 */
export async function commitWithRebuild<BlobStore>(
  client: HistoryV1Client,
  {
    historyId,
    projectId,
    snapshot,
    version,
    origin,
    authors,
    onConflict,
    attemptTimeoutMs,
    deadline,
    maxAttempts = MAX_COMMIT_ATTEMPTS,
  }: CommitOptions,
  blobStore: BlobStore,
  build: CommitBuild<BlobStore>
): Promise<CommitResult> {
  const info = () => ({ historyId, projectId, version })

  let landed: Change[] = []
  // Kept as the cause when the attempts run out: under contention, a change
  // history refuses outright looks just like a stale version.
  let lastError: Error | undefined
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    checkDeadline(deadline, info())
    const { operations, status } = await build({
      snapshot,
      changes: landed,
      blobStore,
    })
    if (status === 'noop') return { status: 'noop', version }

    const rawChanges = [
      new Change(operations, new Date(), [], origin, authors).toRaw(),
    ]
    checkDeadline(deadline, info())
    const outcome = await client.submitChanges(historyId, rawChanges, version, {
      projectId,
      timeoutMs: Math.min(attemptTimeoutMs, msUntil(deadline)),
    })
    if (outcome.status === 'created') {
      return { status: 'applied', version: version + 1 }
    }
    if (outcome.status === 'ambiguous') {
      throw OError.tag(outcome.err, 'commit outcome unknown', info())
    }
    if (outcome.httpStatus !== 422) {
      throw new CommitRejectedError(
        'history rejected the commit',
        { ...info(), httpStatus: outcome.httpStatus },
        outcome.err
      )
    }
    lastError = outcome.err

    const raw = await client.getAllChangesSince(historyId, version)
    if (raw.length === 0) {
      throw new CommitRejectedError(
        'history rejected the commit',
        { ...info(), httpStatus: outcome.httpStatus },
        outcome.err
      )
    }

    // Strict: the lenient mode swallows EditMissingFileError and
    // FileNotFoundError, which on changes history has just accepted would
    // mean this snapshot has diverged from it.
    const changes = raw.map(Change.mustFromRaw)
    snapshot.applyAll(changes, { strict: true })
    version += changes.length
    landed = changes
    onConflict?.()
  }
  throw new TooManyCommitAttemptsError(
    'too many attempts committing a change to history',
    info(),
    lastError
  )
}

function msUntil(deadline?: Date): number {
  return deadline ? deadline.getTime() - Date.now() : Infinity
}

function checkDeadline(deadline: Date | undefined, info: object): void {
  if (msUntil(deadline) <= 0) {
    throw new CommitDeadlineError('deadline passed before the commit landed', {
      ...info,
      deadline,
    })
  }
}
