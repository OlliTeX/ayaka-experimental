// @ts-check

import Path from 'node:path'
import moment from 'moment'
import {
  Change,
  EditFileOperation,
  File,
  MoveFileOperation,
  Operation,
  Origin,
  RestoreFileOrigin,
  RestoreOrigin,
  RestoreProjectOrigin,
  Snapshot,
  chooseRootDocCandidate,
  importedFileMetadata,
  isDocumentMetadata,
  rootDocCandidate,
} from '@overleaf/editor-core'
import { getStringLengthOfBuffer } from '@overleaf/editor-core/lib/blob_utils.js'
import { isTextFilename } from '@overleaf/editor-core/lib/file_type_detector.js'
import { buildSetContentOperations } from '@overleaf/editor-core/lib/build_set_content_operations.js'
import { buildAppendContentOperations } from '@overleaf/editor-core/lib/build_append_content_operations.js'
import { buildReplaceRangeOperations } from '@overleaf/editor-core/lib/build_replace_range_operations.js'
import {
  buildAddRestoredFileOperations,
  buildRestoreFileOperations,
  buildRestoreProjectOperations,
} from '@overleaf/editor-core/lib/build_restore_operations.js'
import {
  CommitRejectedError,
  FILE_PIPELINE_CONCURRENCY,
  MAX_CHANGES_BODY_BYTES,
  TooManyCommitAttemptsError,
  commitWithRebuild,
} from '@overleaf/editor-core/lib/client'
import Metrics from '@overleaf/metrics'
import OError from '@overleaf/o-error'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import Settings from '@overleaf/settings'
import HistoryBlobStore from './HistoryBlobStore.mjs'
import historyClient from './HistoryV1Client.mjs'
import {
  FileTooLargeError,
  NotFoundError,
  TooManyHistoryAttemptsError,
  UnprocessableHistoryChangeError,
} from '../Errors/Errors.js'

/**
 * @import { HistorySnapshot } from '@overleaf/editor-core/lib/client'
 * @import { Blob } from '@overleaf/editor-core'
 * @import { RawSnapshot, RootDocCandidate } from '@overleaf/editor-core/lib/types'
 * @import { CommentRewrite } from '@overleaf/editor-core/lib/build_path_operations'
 */

const COMMIT_ATTEMPT_TIMEOUT_MS = 60_000

// Names to try for a restored copy before giving up on finding a free one.
const MAX_PATHNAME_ATTEMPTS = 10

/**
 * @param {string} historyId
 * @param {number} since
 * @param {object} [opts]
 * @param {number} [opts.until]
 * @return {Promise<Change[]>}
 */
async function fetchChangesSince(historyId, since, { until } = {}) {
  const raw = await historyClient.getAllChangesSince(historyId, since, {
    until,
  })
  // mustFromRaw: a page of changes with a hole in it cannot be carried on from.
  return raw.map(Change.mustFromRaw)
}

/**
 * Follow a pathname through renames the caller did not see, so a write lands
 * on the file it was aimed at. A deleted file keeps its pathname, which is
 * where the write recreates it.
 *
 * @param {string} pathname
 * @param {Change[]} changes - in version order
 * @return {string}
 */
function followMoves(pathname, changes) {
  for (const change of changes) {
    for (const operation of change.getOperations()) {
      if (
        operation instanceof MoveFileOperation &&
        !operation.isRemoveFile() &&
        operation.getPathname() === pathname
      ) {
        pathname = operation.getNewPathname()
      }
    }
  }
  return pathname
}

/**
 * The changes from `from` to the head, taken from the changes the head read
 * already carried when they reach back that far.
 *
 * @param {string} historyId
 * @param {HistorySnapshot} head
 * @param {number} from
 * @return {Promise<Change[]>}
 */
async function changesBetween(historyId, head, from) {
  const to = head.version
  // `from` is ahead of `to` when the caller read a chunk that history has
  // since rewritten.
  if (from >= to) return []

  const startVersion = to - head.changes.length
  if (from >= startVersion) {
    return head.changes.slice(from - startVersion)
  }
  // Stop at the head read above; the commit loop follows whatever lands after.
  const changes = await fetchChangesSince(historyId, from, { until: to })
  return changes.slice(0, to - from)
}

/**
 * Where the files of `from` are at the head, by their pathname at `from`.
 * Files deleted since `from` are left out, since another file can later take
 * their pathname.
 *
 * A pathname that has not moved maps to itself, so a caller can key both
 * versions of the project by the same pathname.
 *
 * `edited` holds the files, by their pathname at `from`, that an edit touched
 * since `from`. The content of any other file is the same at both versions.
 *
 * @param {string} historyId
 * @param {HistorySnapshot} head
 * @param {number} from
 * @param {string[]} pathnames - as they are at `from`
 * @return {Promise<{ moved: Map<string, string>, edited: Set<string> }>}
 */
export async function followPathnamesToHead(historyId, head, from, pathnames) {
  const changes = await changesBetween(historyId, head, from)
  /** @type {Map<string, string>} the pathname at `from`, by the current one */
  const origins = new Map(pathnames.map(pathname => [pathname, pathname]))
  /** @type {Set<string>} */
  const edited = new Set()
  for (const change of changes) {
    for (const operation of change.getOperations()) {
      if (
        !(operation instanceof EditFileOperation) &&
        !(operation instanceof MoveFileOperation)
      ) {
        continue
      }
      const origin = origins.get(operation.getPathname())
      if (origin === undefined) {
        continue
      }
      if (operation instanceof EditFileOperation) {
        edited.add(origin)
        continue
      }
      origins.delete(operation.getPathname())
      if (!operation.isRemoveFile()) {
        origins.set(operation.getNewPathname(), origin)
      }
    }
  }

  /** @type {Map<string, string>} */
  const headPathnames = new Map()
  for (const [headPathname, origin] of origins) {
    headPathnames.set(origin, headPathname)
  }
  /** @type {Map<string, string>} */
  const moved = new Map()
  for (const pathname of pathnames) {
    const headPathname = headPathnames.get(pathname)
    if (headPathname !== undefined) {
      moved.set(pathname, headPathname)
    }
  }
  return { moved, edited }
}

/**
 * Content history cannot hold as text is stored as a blob, making the file binary.
 *
 * @param {string} content
 * @return {boolean}
 */
function isEditableAsString(content) {
  return getStringLengthOfBuffer(Buffer.from(content)) !== null
}

/**
 * Resolve a name as `ProjectRootDocManager.setRootDocFromName` does: quotes
 * stripped, whole path first, then basename. Sorted, so an ambiguous basename
 * always resolves to the same doc.
 *
 * @param {string[]} pathnames
 * @param {string} [name]
 * @return {string | null}
 */
function findDocByName(pathnames, name) {
  if (name == null) return null
  const target = name.replace(/^'|'$/g, '').replace(/^\//, '')
  const docs = [...pathnames].sort()
  return (
    docs.find(pathname => pathname === target) ??
    docs.find(pathname => Path.basename(pathname) === Path.basename(target)) ??
    null
  )
}

/**
 * Only editable docs are eligible: a binary file cannot be opened.
 *
 * @param {Array<{pathname: string, content?: string, fsPath?: string}>} files
 * @param {string} [mainDocName] falls back to the automatic choice if unmatched
 * @return {string | null}
 */
function chooseMainDoc(files, mainDocName) {
  /** @type {Array<{pathname: string, content: string}>} */
  const docs = []
  /** @type {RootDocCandidate[]} */
  const candidates = []
  for (const { pathname, content } of files) {
    if (content == null || !isEditableAsString(content)) continue
    docs.push({ pathname, content })
    const candidate = rootDocCandidate(pathname, content)
    if (candidate !== null) candidates.push(candidate)
  }

  return (
    findDocByName(
      docs.map(doc => doc.pathname),
      mainDocName
    ) ??
    chooseRootDocCandidate(candidates)?.pathname ??
    null
  )
}

/**
 * `endVersion` is 0: a project being created has no other writers to rebase
 * against, unlike `setContent`.
 *
 * @param {object} opts
 * @param {string} opts.projectId
 * @param {string} opts.historyId
 * @param {Array<{pathname: string, content?: string, fsPath?: string}>} opts.files -
 *   `content` for a doc, `fsPath` for a file whose bytes are on disk
 * @param {string} [opts.userId] - the author history records for the change
 * @param {string} [opts.mainDocName] - the doc the project should open on,
 *   where the caller's input names one; falls back to the automatic choice
 * @param {string} [opts.source] - the origin history records for the change
 * @return {Promise<{rootDocPathname: string | null, rawSnapshot: RawSnapshot, version: number}>}
 *   the doc the project should open on, which is recorded in the same change,
 *   and the project's snapshot and version after the import
 */
export async function importFiles({
  projectId,
  historyId,
  files,
  userId,
  mainDocName,
  source = 'upload',
}) {
  const blobStore = new HistoryBlobStore(historyId)

  const rootDocPathname = chooseMainDoc(files, mainDocName)

  const blobs = await promiseMapWithLimit(
    FILE_PIPELINE_CONCURRENCY,
    files,
    async file => {
      if (file.content != null) return await blobStore.putString(file.content)
      if (file.fsPath == null) {
        throw new OError('importFiles: file has neither content nor fsPath', {
          pathname: file.pathname,
        })
      }
      return await blobStore.putFile(file.fsPath)
    }
  )

  const importedAt = new Date()
  const operations = files.map((file, index) => {
    let metadata = {}
    if (file.content == null) {
      metadata = importedFileMetadata(importedAt)
    } else if (file.pathname === rootDocPathname) {
      metadata = { main: true }
    }
    return Operation.addFile(
      file.pathname,
      File.createLazyFromBlobs(blobs[index], undefined, metadata)
    )
  })

  const snapshot = new Snapshot()
  let version = 0
  if (operations.length > 0) {
    const change = new Change(
      operations,
      new Date(),
      [],
      new Origin(source),
      userId ? [userId.toString()] : []
    )
    const outcome = await historyClient.submitChanges(
      historyId,
      [change.toRaw()],
      0,
      { projectId, timeoutMs: COMMIT_ATTEMPT_TIMEOUT_MS }
    )
    if (outcome.status === 'ambiguous') {
      throw outcome.err
    }
    if (outcome.status === 'rejected') {
      throw (
        historyRejection(
          outcome.httpStatus,
          { historyId, projectId, endVersion: 0, status: outcome.httpStatus },
          outcome.err
        ) ?? outcome.err
      )
    }
    change.applyTo(snapshot)
    version = 1
  }

  return { rootDocPathname, rawSnapshot: snapshot.toRaw(), version }
}

/**
 * The project's file tree as history holds it now, the version it stands at,
 * and the changes that carried it there.
 *
 * @param {string} historyId
 * @return {Promise<HistorySnapshot>}
 */
export async function getLatestSnapshot(historyId) {
  return await historyClient.getHeadSnapshot(historyId)
}

/**
 * The project's latest snapshot, and where a pathname of an older version of it
 * has moved to since.
 *
 * @param {string} historyId
 * @param {object} target
 * @param {string} target.pathname
 * @param {number} [target.baseVersion] - the version `pathname` is taken
 *        from; without it the pathname is taken as given
 * @return {Promise<{snapshot: Snapshot, version: number, pathname: string}>}
 */
export async function resolvePathname(historyId, { pathname, baseVersion }) {
  const head = await getLatestSnapshot(historyId)
  const changes =
    baseVersion == null
      ? []
      : await changesBetween(historyId, head, baseVersion)
  return {
    snapshot: head.snapshot,
    version: head.version,
    pathname: followMoves(pathname, changes),
  }
}

/**
 * @param {number | undefined} httpStatus
 * @param {object} info
 * @param {Error} err
 * @return {Error | null}
 */
function historyRejection(httpStatus, info, err) {
  if (httpStatus === 422) {
    return new UnprocessableHistoryChangeError(
      'changes rejected by history',
      info,
      err
    )
  }
  if (httpStatus === 404) {
    return new NotFoundError('project not found in history', info, err)
  }
  if (httpStatus === 413) {
    return new FileTooLargeError('changes too large for history', info, err)
  }
  return null
}

/**
 * Commit a change built against the project's latest snapshot, rebuilding it on
 * top of whatever landed while an attempt was in flight.
 *
 * The snapshot is advanced in place to whatever history has, so a builder sees
 * both the tree it will commit against and the changes it hasn't followed yet.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {object} opts
 * @param {Snapshot} opts.snapshot - History's tree at `version`
 * @param {number} opts.version - The version `snapshot` stands at
 * @param {string | Origin} opts.origin - Recorded as the change's origin
 * @param {string} [opts.userId]
 * @param {string} opts.conflictMetric - Counter incremented on each rebuild
 * @param {(args: {snapshot: Snapshot, changes: Change[], blobStore: HistoryBlobStore}) => Promise<{operations: Operation[], status: 'applied' | 'noop'}>} buildOperations
 *        called once per attempt, with the changes that landed since the previous
 *        one and nothing on the first
 * @return {Promise<{status: 'applied' | 'noop', version: number}>} the version
 *         history is at afterwards; 'noop' when the build reported nothing
 *         to do
 */
async function commitOperations(
  projectId,
  historyId,
  { snapshot, version, origin, userId, conflictMetric },
  buildOperations
) {
  try {
    return await commitWithRebuild(
      historyClient,
      {
        historyId,
        projectId,
        snapshot,
        version,
        origin: origin instanceof Origin ? origin : new Origin(origin),
        authors: userId ? [userId] : [],
        onConflict: () => Metrics.inc(conflictMetric),
        attemptTimeoutMs: COMMIT_ATTEMPT_TIMEOUT_MS,
      },
      new HistoryBlobStore(historyId),
      buildOperations
    )
  } catch (err) {
    const info = { projectId, historyId }
    if (err instanceof CommitRejectedError) {
      const { httpStatus } = /** @type {{ httpStatus?: number }} */ (
        OError.getFullInfo(err)
      )
      const rejection = historyRejection(httpStatus, info, err)
      if (rejection) {
        throw rejection
      }
    }
    if (err instanceof TooManyCommitAttemptsError) {
      throw new TooManyHistoryAttemptsError(
        'too many attempts committing a change to history',
        { ...info, version },
        err
      )
    }
    throw err
  }
}

/**
 * Commit a change to one pathname, following the file to wherever it has
 * moved since `baseVersion`.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname
 * @param {object} opts
 * @param {number} [opts.baseVersion] - The version `pathname` is taken from;
 *        omitted where there is no earlier read to follow moves from
 * @param {string} [opts.userId]
 * @param {string | Origin} opts.source - Recorded as the change's origin
 * @param {string} opts.conflictMetric - Counter incremented on each rebuild
 * @param {(args: {file: File | null | undefined, pathname: string, blobStore: HistoryBlobStore, snapshot: Snapshot}) => Promise<{operations: Operation[], status: 'applied' | 'noop'}>} buildOperations
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 *         the pathname written to and the version history is at afterwards
 */
export async function commitChange(
  projectId,
  historyId,
  pathname,
  { baseVersion, userId, source, conflictMetric },
  buildOperations
) {
  const {
    snapshot,
    version,
    pathname: resolved,
  } = await resolvePathname(historyId, { pathname, baseVersion })
  let target = resolved

  try {
    const result = await commitOperations(
      projectId,
      historyId,
      { snapshot, version, origin: source, userId, conflictMetric },
      async ({ snapshot, changes, blobStore }) => {
        // A change that landed during an attempt can rename the target, just
        // like one that landed before the write started.
        target = followMoves(target, changes)
        return await buildOperations({
          file: snapshot.getFile(target),
          pathname: target,
          blobStore,
          snapshot,
        })
      }
    )
    return { ...result, pathname: target }
  } catch (err) {
    if (err instanceof TooManyHistoryAttemptsError) {
      throw OError.tag(err, err.message, { pathname: target })
    }
    throw err
  }
}

/**
 * Set the content of one pathname, creating the file where the pathname is
 * free.
 *
 * Exactly one of `blob` and `content` says what to write. A blob lands byte
 * for byte, replacing what is there. Content is edited into an editable file
 * in place, keeping its comments and tracked changes.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname
 * @param {object} opts
 * @param {number} opts.baseVersion - The version `pathname` is taken from
 * @param {Blob} [opts.blob] - A blob of this project holding the new content
 * @param {string} [opts.content] - The new content
 * @param {object} [opts.metadata] - Replaces the file's metadata
 * @param {{userId: string, ts: Date}} [opts.tracking] - Record the change as
 *        tracked changes (ignored when writing a blob)
 * @param {string} [opts.userId]
 * @param {string} opts.source - Recorded as the change's origin
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 *         the pathname written to and the version history is at afterwards;
 *         'noop' when the file already holds this content and metadata, in which
 *         case nothing was committed
 */
export async function setContent(
  projectId,
  historyId,
  pathname,
  { baseVersion, blob, content, metadata, tracking, userId, source }
) {
  return await commitChange(
    projectId,
    historyId,
    pathname,
    {
      baseVersion,
      userId,
      source,
      conflictMetric: 'history_ot_set_content_conflict',
    },
    async ({ file, pathname, blobStore }) =>
      await buildSetContentOperations({
        file,
        pathname,
        blob,
        content,
        metadata,
        tracking,
        blobStore,
      })
  )
}

/**
 * Append content to one pathname in a project whose files live in history.
 *
 * Creates the file holding the content where the pathname is free, and inserts
 * at the end of what is there otherwise. The insert is positioned afresh on
 * every attempt, so content that landed while an attempt was in flight is
 * appended after rather than reverted.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname
 * @param {object} opts
 * @param {number} opts.baseVersion - The version `pathname` is taken from
 * @param {string} opts.content - The content to append, separator included
 * @param {object} [opts.metadata] - Metadata for a file this creates
 * @param {{userId: string, ts: Date}} [opts.tracking] - Record the insert as a
 *        tracked change
 * @param {string} [opts.userId]
 * @param {string} opts.source - Recorded as the change's origin
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 * @throws {NotEditableError} if the file at the pathname is not editable
 */
export async function appendContent(
  projectId,
  historyId,
  pathname,
  { baseVersion, content, metadata, tracking, userId, source }
) {
  return await commitChange(
    projectId,
    historyId,
    pathname,
    {
      baseVersion,
      userId,
      source,
      conflictMetric: 'history_ot_append_content_conflict',
    },
    async ({ file, pathname, blobStore }) =>
      await buildAppendContentOperations({
        file,
        pathname,
        content,
        metadata,
        tracking,
        blobStore,
      })
  )
}

/**
 * Replace a range of one pathname in a project whose files live in history.
 *
 * `computeEdit` is given the content of the file and says which range to
 * replace and with what. It runs again on every attempt, against the content
 * as it then stands, so the range is positioned afresh and content that landed
 * while an attempt was in flight is kept rather than reverted.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname
 * @param {object} opts
 * @param {number} opts.baseVersion - The version `pathname` is taken from
 * @param {(content: string | null | undefined) => {start: number, end: number, text: string}[] | null} opts.computeEdit -
 *        Given the content of the file as a reader sees it, tracked deletes
 *        left out, returns the ranges to replace with their given `text`s, or
 *        null to leave the file alone. The offsets are into that same content;
 *        the tracked deletes are kept where they are
 * @param {{userId: string, ts: Date}} [opts.tracking] - Record the edit as
 *        tracked changes
 * @param {string} [opts.userId]
 * @param {string} opts.source - Recorded as the change's origin
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 *         'noop' when `computeEdit` returns null
 * @throws {NotEditableError} if the file at the pathname is not editable
 */
export async function replaceContent(
  projectId,
  historyId,
  pathname,
  { baseVersion, computeEdit, tracking, userId, source }
) {
  return await commitChange(
    projectId,
    historyId,
    pathname,
    {
      baseVersion,
      userId,
      source,
      conflictMetric: 'history_ot_replace_content_conflict',
    },
    async ({ file, pathname, blobStore }) => {
      if (!file) {
        throw new NotFoundError(`File not found at pathname: ${pathname}`)
      }
      await file.load('eager', blobStore)
      if (!file.isEditable() || !isDocumentMetadata(file.getMetadata())) {
        throw new File.NotEditableError()
      }
      const edits = computeEdit(file.getContent({ filterTrackedDeletes: true }))
      if (edits == null) return { operations: [], status: 'noop' }
      return buildReplaceRangeOperations({ file, pathname, edits, tracking })
    }
  )
}

/**
 * The project as it stood at `version`.
 *
 * @param {string} historyId
 * @param {number} version
 * @return {Promise<HistorySnapshot>}
 */
export async function getSnapshotAtVersion(historyId, version) {
  return await historyClient.getSnapshotAtVersion(historyId, version)
}

/**
 * Version 0 is the only version with no recorded date, so restoring to it is
 * refused rather than dated to the moment it was asked for.
 *
 * @param {HistorySnapshot} restored
 * @return {Date}
 * @throws {UnprocessableHistoryChangeError}
 */
function restoredTimestamp(restored) {
  if (restored.timestamp == null) {
    throw new UnprocessableHistoryChangeError(
      'history has no date for the version to restore',
      { version: restored.version }
    )
  }
  return restored.timestamp
}

/**
 * A restored comment in the old format says it was resolved, but not by whom
 * or when. It is credited to the user restoring it, now.
 *
 * @param {string | undefined} userId
 * @return {{userId: string, ts: Date} | undefined}
 */
function legacyResolutionFor(userId) {
  if (userId == null) return undefined
  return { userId, ts: new Date() }
}

/**
 * Restore one file to what `restored` holds at `pathname`. Root doc and main
 * bibliography flags elsewhere in the project are left alone.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname
 * @param {HistorySnapshot} restored - The version being restored to
 * @param {object} [opts]
 * @param {CommentRewrite} [opts.commentRewrite]
 * @param {(snapshot: Snapshot, pathname: string) => Promise<void>} [opts.refreshCommentRewrite]
 *        called with the snapshot each attempt is built on, to extend
 *        `commentRewrite` in place
 * @param {string} [opts.userId]
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 * @throws {NotFoundError} where the version holds no file at the pathname
 */
export async function restoreFile(
  projectId,
  historyId,
  pathname,
  restored,
  { commentRewrite, refreshCommentRewrite, userId } = {}
) {
  const targetFile = restored.snapshot.getFile(pathname)
  if (targetFile == null) {
    throw new NotFoundError('version holds no file at that pathname', {
      projectId,
      historyId,
      pathname,
      version: restored.version,
    })
  }

  return await commitChange(
    projectId,
    historyId,
    pathname,
    {
      userId,
      source: new RestoreFileOrigin(
        restored.version,
        pathname,
        restoredTimestamp(restored)
      ),
      conflictMetric: 'history_ot_restore_file_conflict',
    },
    async ({ file, pathname, blobStore, snapshot }) => {
      if (refreshCommentRewrite) {
        await refreshCommentRewrite(snapshot, pathname)
      }
      return await buildRestoreFileOperations({
        liveFile: file,
        targetFile,
        pathname,
        commentRewrite,
        legacyResolution: legacyResolutionFor(userId),
        blobStore,
      })
    }
  )
}

/**
 * One change, so the project is never half restored.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {HistorySnapshot} restored - The version being restored to
 * @param {object} [opts]
 * @param {Map<string, CommentRewrite>} [opts.commentRewrites] - By pathname
 * @param {string} [opts.userId]
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathnames: string[]}>}
 *         'noop' where the project already holds what the version records
 */
export async function restoreProject(
  projectId,
  historyId,
  restored,
  { commentRewrites, userId } = {}
) {
  const head = await getLatestSnapshot(historyId)
  const result = await commitOperations(
    projectId,
    historyId,
    {
      snapshot: head.snapshot,
      version: head.version,
      origin: new RestoreProjectOrigin(
        restored.version,
        restoredTimestamp(restored)
      ),
      userId,
      conflictMetric: 'history_ot_restore_project_conflict',
    },
    async ({ snapshot, blobStore }) =>
      await buildRestoreProjectOperations({
        head: snapshot,
        target: restored.snapshot,
        commentRewrites,
        legacyResolution: legacyResolutionFor(userId),
        // A single-file restore is bounded by the editable doc size limit and
        // cannot reach this.
        maxBytes: MAX_CHANGES_BODY_BYTES,
        blobStore,
      })
  )
  return { ...result, pathnames: restored.snapshot.getFilePathnames() }
}

/**
 * A pathname nothing is at can still be unusable: a file at `a` makes `a/b` a file below a file, which is not a tree.
 *
 * @param {Snapshot} snapshot
 * @param {string} pathname
 * @return {boolean}
 */
function isPathnameFree(snapshot, pathname) {
  return (
    snapshot.getFile(pathname) == null &&
    !snapshot.getFileMap().wouldConflict(pathname, null)
  )
}

/**
 * Named like the mongo-backed restore would, so what a user sees doesn't
 * depend on which store their project is in; the attempt count covers the rare second-level clash the date alone won't.
 *
 * @param {Snapshot} snapshot - The project as history holds it now
 * @param {string} pathname
 * @return {string}
 * @throws {UnprocessableHistoryChangeError} where every candidate is taken
 */
function freePathname(snapshot, pathname) {
  if (isPathnameFree(snapshot, pathname)) return pathname

  const dirname = Path.dirname(pathname)
  const prefix = dirname === '.' ? '' : `${dirname}/`
  const extname = Path.extname(pathname)
  const basename = Path.basename(pathname, extname)
  const date = moment(new Date()).format('Do MMM YY H:mm:ss')

  for (let attempt = 1; attempt <= MAX_PATHNAME_ATTEMPTS; attempt++) {
    const suffix = attempt === 1 ? '' : `-${attempt}`
    const candidate = `${prefix}${basename} (Restored on ${date})${suffix}${extname}`
    if (isPathnameFree(snapshot, candidate)) return candidate
  }
  throw new UnprocessableHistoryChangeError(
    'no free pathname to restore the file to',
    { pathname }
  )
}

/**
 * Add the file `restored` holds at `pathname` as a copy. Nothing is replaced,
 * so a taken pathname gets the copy beside it.
 *
 * @param {string} projectId - The mongo project id
 * @param {string} historyId
 * @param {string} pathname - The pathname the file was deleted from
 * @param {HistorySnapshot} restored - The version to take the file from
 * @param {object} [opts]
 * @param {CommentRewrite} [opts.commentRewrite]
 * @param {(snapshot: Snapshot, pathname: string) => Promise<void>} [opts.refreshCommentRewrite]
 *        called with the snapshot and pathname each attempt is built on, to
 *        extend `commentRewrite` in place
 * @param {string} [opts.userId]
 * @return {Promise<{status: 'applied' | 'noop', version: number, pathname: string}>}
 *         the pathname the copy was added at
 * @throws {NotFoundError} where the version holds no file at the pathname
 */
export async function addRestoredFile(
  projectId,
  historyId,
  pathname,
  restored,
  { commentRewrite, refreshCommentRewrite, userId } = {}
) {
  if (restored.snapshot.getFile(pathname) == null) {
    throw new NotFoundError('version holds no file at that pathname', {
      projectId,
      historyId,
      pathname,
      version: restored.version,
    })
  }

  const head = await getLatestSnapshot(historyId)
  let target = pathname

  const result = await commitOperations(
    projectId,
    historyId,
    {
      snapshot: head.snapshot,
      version: head.version,
      origin: new RestoreOrigin(restored.version, restoredTimestamp(restored)),
      userId,
      conflictMetric: 'history_ot_add_restored_file_conflict',
    },
    async ({ snapshot, blobStore }) => {
      // Chosen per attempt: a change landing meanwhile may take the pathname.
      target = freePathname(snapshot, pathname)
      if (refreshCommentRewrite) {
        await refreshCommentRewrite(snapshot, target)
      }
      return await buildAddRestoredFileOperations({
        file: restored.snapshot.getFile(pathname),
        pathname: target,
        head: snapshot,
        commentRewrite,
        legacyResolution: legacyResolutionFor(userId),
        blobStore,
      })
    }
  )
  return { ...result, pathname: target }
}

const fileTypeDetectionConfig = {
  editableFilenames: Settings.editableFilenames,
  textExtensions: Settings.textExtensions,
  maxDocLength: Settings.max_doc_length,
}

/**
 * @param {import('@overleaf/editor-core').File | null} file
 * @param {string} path
 * @returns {'doc' | 'file'}
 */
export function getEntityTypeFromHistory(file, path) {
  if (
    isTextFilename(path, fileTypeDetectionConfig) &&
    file?.isEditable() &&
    isDocumentMetadata(file.getMetadata())
  ) {
    return 'doc'
  }
  return 'file'
}
