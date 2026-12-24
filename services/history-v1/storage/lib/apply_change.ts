import OError from '@overleaf/o-error'
import metrics from '@overleaf/metrics'
import logger from '@overleaf/logger'
import * as core from '@overleaf/editor-core'
const { Chunk, rebaseChanges, editorChangeIdentity, isSameEditorChange } = core
import { BlobStore } from './blob_store/index.ts'
import * as chunkStore from './chunk_store/index.ts'
import {
  BaseVersionConflictError,
  VersionOutOfBoundsError,
} from './chunk_store/errors.ts'
import queueChanges from './queue_changes.ts'
import { InvalidChangeError } from './errors.ts'
import type { Change } from '@overleaf/editor-core'

export type ApplyChangeResult =
  | {
      status: 'applied'
      latestVersion: number
      change: Change
      baseVersion: number
    }
  | { status: 'dedupe'; latestVersion: number; change: Change }
  | { status: 'no-op'; latestVersion: number }

/**
 * Apply a single change from an editor client: rebase it onto whatever landed
 * since its base version, and queue it at the head. The buffer's
 * compare-and-set serialises concurrent writers; the loop below retries the
 * writer that lost.
 */

// Each conflict costs a read and another attempt. The total has to stay well
// inside the request timeout the client's resend is waiting on.
const MAX_ATTEMPTS = 3

// Past this many pages the client is told to resync. An unbounded read would
// blow the request budget, and a partial one would rebase onto the wrong
// target.
const MAX_CHANGE_PAGES = 100

// Below this level, commitChanges persists imported changes straight to the
// chunk store, so a project written through both paths would end up with a
// broken version sequence.
export const MIN_HISTORY_BUFFER_LEVEL = 3

export class ResyncNeededError extends OError {}
export class NotBufferBackedError extends OError {}
export class TooManyRebaseAttemptsError extends OError {}

/**
 * Whether a change read back from history is the one being applied, using
 * editor-core's `editorChangeIdentity` (which the editor also compares on).
 *
 * A change whose historyClientId was trimmed cannot match. That is fine:
 * trimming only reaches changes that are no longer a client's latest.
 */
function isSameChange(change: Change, candidate: Change): boolean {
  return isSameEditorChange(
    editorChangeIdentity(change.toRaw()),
    editorChangeIdentity(candidate.toRaw())
  )
}

/**
 * Reject a change that adds a file by value rather than by blob hash.
 *
 * Draining the buffer loads each change's files lazily
 * (`persist_buffer.js`, `change.loadFiles('lazy', …)`), and `toLazy` is only
 * implemented for the hash-backed file data — not for inline content. Queueing a
 * change that carries content would therefore succeed here and then break the
 * background worker for the whole project, so refuse it at the boundary.
 *
 * Clients upload the blob first (`PUT /projects/:historyId/blobs/:hash`) and
 * reference it by hash. This is also what history's other writers do: the changes
 * `importChanges` receives from project-history are hash-backed for the same
 * reason.
 */
function assertFilesAreHashBacked(change: Change): void {
  for (const operation of change.getOperations()) {
    const raw = operation.toRaw()
    if (!('file' in raw)) continue
    if (raw.file && typeof raw.file === 'object' && 'hash' in raw.file) continue
    throw new InvalidChangeError('file must be given by hash, not by content', {
      pathname: raw.pathname,
    })
  }
}

/**
 * Turn the files a change adds into what their blobs say they are.
 *
 * A file arrives by hash and nothing else -- the route's schema accepts no more --
 * so this is what gives it a length, and with it whether history holds it as text.
 * Reading the blob rather than being told is the point: what is queued here is
 * what the other editors are told and what the changes route serves back, and a
 * length a client made up would travel just as far.
 *
 * Loading also settles that the project can reach every blob referenced, which is
 * what stops a client naming a blob that belongs to another project. A hash it
 * cannot reach fails here rather than further in.
 *
 * The change is mutated in place, as loadFiles does.
 */
async function loadFilesFromBlobs(
  historyId: string,
  change: Change
): Promise<void> {
  // Unbatched: an editor change adds a file or two, and BatchBlobStore is for
  // loading a whole chunk's worth.
  try {
    await change.loadFiles('lazy', new BlobStore(historyId))
  } catch (err) {
    if (err instanceof core.Blob.NotFoundError) {
      throw new InvalidChangeError(
        'unknown blob referenced by change',
        { historyId },
        err
      )
    }
    throw err
  }
}

/**
 * Read every change committed after `since`, paging through chunks. Fails
 * rather than truncating, since rebasing onto an incomplete set is silently
 * wrong.
 *
 * Resolves to the changes in version order.
 */
async function readChangesSince(
  historyId: string,
  since: number
): Promise<Change[]> {
  const allChanges: Change[] = []
  let from = since
  for (let page = 0; page < MAX_CHANGE_PAGES; page++) {
    let changes: Change[], hasMore: boolean
    try {
      ;({ changes, hasMore } = await chunkStore.getChangesSinceVersion(
        historyId,
        from
      ))
    } catch (err) {
      if (err instanceof VersionOutOfBoundsError) {
        throw new ResyncNeededError('base version is no longer readable', {
          historyId,
          since,
          from,
        })
      }
      throw err
    }
    allChanges.push(...changes)
    from += changes.length
    if (!hasMore || changes.length === 0) return allChanges
  }

  throw new ResyncNeededError('too many changes to read back for a rebase', {
    historyId,
    since,
    pages: MAX_CHANGE_PAGES,
    changes: allChanges.length,
  })
}

/**
 * Apply one change from an editor client, rebasing it if the head has moved.
 *
 * The change is already carrying its author and origin; mongoProjectId is
 * the project the editor has open; baseVersion is the version the client
 * built it against; rolloutOptions come from
 * Rollout.getHistoryBufferLevelOptions.
 */
async function applyChange(
  historyId: string,
  mongoProjectId: string,
  change: Change,
  baseVersion: number,
  rolloutOptions: { historyBufferLevel: number }
): Promise<ApplyChangeResult> {
  const { historyBufferLevel } = rolloutOptions
  if (historyBufferLevel < MIN_HISTORY_BUFFER_LEVEL) {
    throw new NotBufferBackedError(
      'project is not on a buffer-backed history level',
      { historyId, historyBufferLevel }
    )
  }

  assertFilesAreHashBacked(change)
  await loadFilesFromBlobs(historyId, change)

  let pending = change
  let version = baseVersion

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      // Queue via queueChanges rather than the buffer directly: it validates
      // the change against a hollow snapshot before anything is written, which
      // is what rejects a malformed operation and a blob the project cannot
      // reach. Queue only, no synchronous persist -- the background worker
      // picks the project up from the persist-time key this sets.
      await queueChanges(historyId, [pending], version, {
        mongoProjectId,
      }).catch(err => {
        // queueChanges validates against a hollow snapshot loaded from this
        // project's BlobStore, so a hash the project cannot reach fails there --
        // which is the check that a client cannot reference someone else's blob.
        // See HashFileData.toHollow.
        if (err instanceof core.Blob.NotFoundError) {
          throw new InvalidChangeError(
            'unknown blob referenced by change',
            { historyId },
            err
          )
        }
        throw err
      })
      metrics.inc('history_ot_apply_change', 1, { status: 'applied' })
      return {
        status: 'applied',
        latestVersion: version + 1,
        baseVersion: version,
        change: pending,
      }
    } catch (err) {
      if (
        !(err instanceof Chunk.ConflictingEndVersion) &&
        !(err instanceof BaseVersionConflictError)
      ) {
        throw err
      }

      // If history has not reached the base version, there is nothing to
      // rebase onto, so the client has to rebuild from a snapshot.
      if (
        err instanceof Chunk.ConflictingEndVersion &&
        err.latestEndVersion < version
      ) {
        throw new ResyncNeededError('base version is ahead of history', {
          historyId,
          baseVersion: version,
          latestVersion: err.latestEndVersion,
        })
      }

      const intervening = await readChangesSince(historyId, version)
      const headVersion = version + intervening.length

      const landed = intervening.find(candidate =>
        isSameChange(pending, candidate)
      )
      if (landed) {
        // A resend of a change that already landed; placing it again would
        // apply it twice.
        metrics.inc('history_ot_apply_change', 1, { status: 'dedupe' })
        return { status: 'dedupe', latestVersion: headVersion, change: landed }
      }

      const [rebased] = rebaseChanges([pending], intervening)
      if (!rebased) {
        // Everything the change did is already reflected in what landed.
        metrics.inc('history_ot_apply_change', 1, { status: 'no-op' })
        return { status: 'no-op', latestVersion: headVersion }
      }

      logger.debug(
        { historyId, baseVersion: version, headVersion, attempt },
        'rebasing history-ot change onto concurrent changes'
      )
      pending = rebased
      version = headVersion
    }
  }

  metrics.inc('history_ot_apply_change', 1, { status: 'too-many-attempts' })
  throw new TooManyRebaseAttemptsError(
    'could not apply change under conflict',
    {
      historyId,
      baseVersion,
      attempts: MAX_ATTEMPTS,
    }
  )
}

export default applyChange
