import { isClean } from '../safe_pathname.ts'
import {
  buildSyncOperations,
  checkSyncFileTree,
} from '../build_sync_operations.ts'
import { CachingBlobStore } from '../caching_blob_store.ts'
import { getDiffWorkerPool } from '../diff_worker_pool.ts'
import { SyncBadPathnameError } from '../errors.ts'
import type { FileTypeConfig } from '../file_type_detector.ts'
import type Origin from '../origin/index.ts'
import type { SyncDelta } from '../sync_delta.ts'
import { HistoryV1BlobStore } from './blob_store.ts'
import type { HistoryV1Client } from './client.ts'
import { commitWithRebuild } from './commit.ts'
import type { CommitResult } from './commit.ts'
import { MAX_CHANGES_BODY_BYTES } from './limits.ts'
import { prepareSyncFiles } from './prepare_sync_files.ts'
import type { OpenFile } from './prepare_sync_files.ts'
import type { SourceHash } from '../types.ts'

/**
 * Bring the project's history to what `delta` says, as one change. Pathnames,
 * and the file tree they make, are checked before any file is read or written.
 * On a rebuild the delta wins on its pathnames, and every other pathname keeps
 * its edits.
 *
 * @param opts.chooseRootDoc for a new project: choose a root doc in the change
 * @throws {SyncBadPathnameError} a pathname a project may not hold
 * @throws the errors of buildSyncOperations and commitWithRebuild
 */
async function syncToHistory({
  client,
  historyId,
  projectId,
  origin,
  authors,
  delta,
  openFile,
  fileTypeConfig,
  maxFiles,
  onConflict,
  attemptTimeoutMs,
  uploadTimeoutMs,
  deadline,
  chooseRootDoc = false,
}: {
  client: HistoryV1Client
  historyId: string
  projectId: string
  origin: Origin
  authors: string[]
  delta: SyncDelta
  openFile: OpenFile
  fileTypeConfig: FileTypeConfig
  maxFiles: number
  onConflict?: () => void
  attemptTimeoutMs: number
  uploadTimeoutMs?: number
  deadline?: Date
  chooseRootDoc?: boolean
}): Promise<CommitResult & { sourceHashes: SourceHash[] }> {
  // Only pathnames written: history holds no unclean pathname, so a removal or
  // move source naming one is skipped like any other it doesn't hold.
  const pathnames = [
    ...delta.upserts.map(({ pathname }) => pathname),
    ...delta.moves.map(({ to }) => to),
  ]
  for (const pathname of pathnames) {
    if (!isClean(pathname)) {
      throw new SyncBadPathnameError('pathname not allowed in a project', {
        pathname,
      })
    }
  }

  const head = await client.getHeadSnapshot(historyId)
  checkSyncFileTree(head.snapshot, delta, maxFiles)
  const blobStore = new CachingBlobStore(
    new HistoryV1BlobStore(client, historyId)
  )
  const prepared = await prepareSyncFiles({
    client,
    historyId,
    head: head.snapshot,
    upserts: delta.upserts,
    moves: delta.moves,
    openFile,
    fileTypeConfig,
    blobStore,
    collectRootDocCandidates: chooseRootDoc,
    uploadTimeoutMs,
  })

  const pool = getDiffWorkerPool()
  const importedAt = new Date()

  const commitResult = await commitWithRebuild(
    client,
    {
      historyId,
      projectId,
      snapshot: head.snapshot,
      version: head.version,
      origin,
      authors,
      onConflict,
      attemptTimeoutMs,
      deadline,
    },
    blobStore,
    async ({ snapshot, blobStore }) =>
      await buildSyncOperations({
        head: snapshot,
        upserts: prepared.upserts,
        removals: delta.removals,
        moves: prepared.moves,
        rootDocCandidates: chooseRootDoc
          ? prepared.rootDocCandidates
          : undefined,
        maxBytes: MAX_CHANGES_BODY_BYTES,
        maxFiles,
        importedAt,
        blobStore,
        diff: pool ? (before, after) => pool.diff(before, after) : undefined,
      })
  )
  return {
    ...commitResult,
    sourceHashes: prepared.sourceHashes,
  }
}

export { syncToHistory }
