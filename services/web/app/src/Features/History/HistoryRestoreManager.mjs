// @ts-check

// Comment threads for a version restore. A thread id belongs to one doc, so a
// restored comment whose id is still used elsewhere first gets its own thread.

import { promiseMapWithLimit } from '@overleaf/promise-utils'
import { FILE_PIPELINE_CONCURRENCY } from '@overleaf/editor-core/lib/client'
import ChatApiHandler from '../Chat/ChatApiHandler.mjs'
import ChatManager from '../Chat/ChatManager.mjs'
import EditorRealTimeController from '../Editor/EditorRealTimeController.mjs'
import HistoryBlobStore from './HistoryBlobStore.mjs'
import * as HistoryOTContentManager from './HistoryOTContentManager.mjs'

/**
 * @import { File, Snapshot } from '@overleaf/editor-core'
 * @import { RangesBlob } from '@overleaf/editor-core/lib/types'
 */

/**
 * @typedef {{id: string, createdBy?: string}} RestoredComment
 */

/**
 * What a restore does to the comment ids it brings back, and the creators it
 * fills in for comments that record none.
 *
 * @typedef {{commentIdMap: Map<string, string>, dropCommentIds: Set<string>, creators: Map<string, string>}} CommentRewrite
 */

/** @return {CommentRewrite} */
function emptyCommentRewrite() {
  return {
    commentIdMap: new Map(),
    dropCommentIds: new Set(),
    creators: new Map(),
  }
}

/**
 * The comments of an editable file. A ranges hash is read on its own, which is
 * far cheaper than loading the file; a file with a content hash and no ranges
 * hash has none.
 *
 * @param {File} file
 * @param {HistoryBlobStore} blobStore
 * @return {Promise<RestoredComment[]>}
 */
async function commentsOf(file, blobStore) {
  if (!file.isEditable()) return []

  const rangesHash = file.getRangesHash()
  if (rangesHash) {
    /** @type {RangesBlob} */
    const ranges = await blobStore.getObject(rangesHash)
    return (ranges?.comments ?? []).map(comment => ({
      id: comment.id,
      createdBy: comment.createdBy,
    }))
  }
  if (file.getHash() != null) return []

  const data = await file.loadEager(blobStore)
  return data
    .getComments()
    .toArray()
    .map(comment => ({ id: comment.id, createdBy: comment.createdBy }))
}

/**
 * The comments of every file of a snapshot, by pathname.
 *
 * @param {Snapshot} snapshot
 * @param {HistoryBlobStore} blobStore
 * @param {object} [opts]
 * @param {string} [opts.except] leave this pathname out
 * @return {Promise<Map<string, RestoredComment[]>>}
 */
async function commentsBySnapshotPathname(
  snapshot,
  blobStore,
  { except } = {}
) {
  /** @type {Map<string, RestoredComment[]>} */
  const byPathname = new Map()
  await promiseMapWithLimit(
    FILE_PIPELINE_CONCURRENCY,
    snapshot.getFilePathnames().filter(pathname => pathname !== except),
    /** @param {string} pathname */
    async pathname => {
      const file = snapshot.getFile(pathname)
      if (file == null) return
      const comments = await commentsOf(file, blobStore)
      if (comments.length > 0) byPathname.set(pathname, comments)
    }
  )
  return byPathname
}

/**
 * Extend a comment rewrite in place: duplicate a thread still used elsewhere,
 * and drop one the chat service no longer has. Safe to call again on a retry --
 * an id already mapped or dropped is not reconsidered.
 *
 * @param {string} projectId
 * @param {RestoredComment[]} comments
 * @param {CommentRewrite} rewrite - extended in place
 * @param {Set<string>} liveElsewhere
 * @return {Promise<Record<string, any>>} the restored threads, by the id they
 *         end up under, ready to send to clients
 */
async function extendCommentRewrite(
  projectId,
  comments,
  rewrite,
  liveElsewhere
) {
  if (comments.length === 0) return {}

  const claimed = comments
    .map(comment => comment.id)
    .filter(
      id =>
        liveElsewhere.has(id) &&
        !rewrite.commentIdMap.has(id) &&
        !rewrite.dropCommentIds.has(id)
    )
  if (claimed.length > 0) {
    const { newThreads } =
      await ChatApiHandler.promises.duplicateCommentThreads(projectId, claimed)
    for (const [id, result] of Object.entries(newThreads ?? {})) {
      if (result?.error || !result?.duplicateId) {
        rewrite.dropCommentIds.add(id)
        continue
      }
      rewrite.commentIdMap.set(id, result.duplicateId)
    }
  }

  const threadData = await ChatApiHandler.promises.generateThreadData(
    projectId,
    restoredIds(comments, rewrite)
  )
  for (const comment of comments) {
    if (rewrite.dropCommentIds.has(comment.id)) continue
    const id = rewrite.commentIdMap.get(comment.id) ?? comment.id
    const thread = threadData[id]
    if (thread == null) {
      rewrite.dropCommentIds.add(comment.id)
      continue
    }
    const opener = thread.messages?.[0]?.user_id
    if (comment.createdBy == null && opener != null) {
      rewrite.creators.set(comment.id, opener)
    }
  }

  /** @type {Record<string, any>} */
  const threads = {}
  for (const id of restoredIds(comments, rewrite)) {
    threads[id] = threadData[id]
  }
  await ChatManager.promises.injectUserInfoIntoThreads(threads)
  return threads
}

/**
 * The ids the restored comments end up under.
 *
 * @param {RestoredComment[]} comments
 * @param {CommentRewrite} rewrite
 * @return {string[]}
 */
function restoredIds(comments, rewrite) {
  return comments
    .filter(comment => !rewrite.dropCommentIds.has(comment.id))
    .map(comment => rewrite.commentIdMap.get(comment.id) ?? comment.id)
}

/**
 * Send the restored threads to connected clients, which load threads only when
 * the editor opens, so they can show the messages of comments a restore brought
 * back.
 *
 * @param {string} projectId
 * @param {Record<string, any>} threads
 */
function broadcastRestoredThreads(projectId, threads) {
  if (Object.keys(threads).length === 0) return
  EditorRealTimeController.emitToRoom(projectId, 'new-comment-threads', threads)
}

/**
 * The ids the project uses outside one pathname.
 *
 * @param {Snapshot} snapshot
 * @param {HistoryBlobStore} blobStore
 * @param {string} except
 * @return {Promise<Set<string>>}
 */
async function idsInUseElsewhere(snapshot, blobStore, except) {
  const byPathname = await commentsBySnapshotPathname(snapshot, blobStore, {
    except,
  })
  return new Set(
    [...byPathname.values()].flatMap(comments =>
      comments.map(comment => comment.id)
    )
  )
}

/**
 * @param {{_id: string, overleaf: {history: {id: string}}}} project
 * @param {object} args
 * @param {number} args.version
 * @param {string} args.pathname
 * @param {string} args.userId
 * @return {Promise<{pathname: string, version: number}>}
 */
export async function revertFileInHistory(
  project,
  { version, pathname, userId }
) {
  const projectId = project._id.toString()
  const historyId = project.overleaf.history.id.toString()
  const blobStore = new HistoryBlobStore(historyId)

  const restored = await HistoryOTContentManager.getSnapshotAtVersion(
    historyId,
    version
  )
  const file = restored.snapshot.getFile(pathname)
  const comments = file == null ? [] : await commentsOf(file, blobStore)
  const rewrite = emptyCommentRewrite()
  let threads = {}

  const result = await HistoryOTContentManager.restoreFile(
    projectId,
    historyId,
    pathname,
    restored,
    {
      userId,
      commentRewrite: rewrite,
      refreshCommentRewrite: async (snapshot, target) => {
        threads = await extendCommentRewrite(
          projectId,
          comments,
          rewrite,
          await idsInUseElsewhere(snapshot, blobStore, target)
        )
      },
    }
  )

  broadcastRestoredThreads(projectId, threads)
  return { pathname: result.pathname, version: result.version }
}

/**
 * Nothing is duplicated: an id belongs to one doc, so there's nothing left over for a restored comment to collide with.
 *
 * @param {{_id: string, overleaf: {history: {id: string}}}} project
 * @param {object} args
 * @param {number} args.version
 * @param {string} args.userId
 * @return {Promise<{pathnames: string[], version: number}>}
 */
export async function revertProjectInHistory(project, { version, userId }) {
  const projectId = project._id.toString()
  const historyId = project.overleaf.history.id.toString()
  const blobStore = new HistoryBlobStore(historyId)

  const restored = await HistoryOTContentManager.getSnapshotAtVersion(
    historyId,
    version
  )
  const byPathname = await commentsBySnapshotPathname(
    restored.snapshot,
    blobStore
  )

  /** @type {Map<string, CommentRewrite>} */
  const rewrites = new Map()
  /** @type {Record<string, any>} */
  const threads = {}
  for (const [pathname, comments] of byPathname) {
    const rewrite = emptyCommentRewrite()
    Object.assign(
      threads,
      await extendCommentRewrite(projectId, comments, rewrite, new Set())
    )
    rewrites.set(pathname, rewrite)
  }

  const result = await HistoryOTContentManager.restoreProject(
    projectId,
    historyId,
    restored,
    { commentRewrites: rewrites, userId }
  )

  broadcastRestoredThreads(projectId, threads)
  return { pathnames: result.pathnames, version: result.version }
}

/**
 * @param {{_id: string, overleaf: {history: {id: string}}}} project
 * @param {object} args
 * @param {number} args.version
 * @param {string} args.pathname
 * @param {string} args.userId
 * @return {Promise<{pathname: string, version: number}>}
 */
export async function restoreFileInHistory(
  project,
  { version, pathname, userId }
) {
  const projectId = project._id.toString()
  const historyId = project.overleaf.history.id.toString()
  const blobStore = new HistoryBlobStore(historyId)

  const restored = await HistoryOTContentManager.getSnapshotAtVersion(
    historyId,
    version
  )
  const file = restored.snapshot.getFile(pathname)
  const comments = file == null ? [] : await commentsOf(file, blobStore)
  const rewrite = emptyCommentRewrite()
  let threads = {}

  const result = await HistoryOTContentManager.addRestoredFile(
    projectId,
    historyId,
    pathname,
    restored,
    {
      userId,
      commentRewrite: rewrite,
      // Additive: the copy cannot claim any id the project still uses,
      // including at the pathname it came from.
      refreshCommentRewrite: async snapshot => {
        threads = await extendCommentRewrite(
          projectId,
          comments,
          rewrite,
          await idsInUseElsewhere(snapshot, blobStore, '')
        )
      },
    }
  )

  broadcastRestoredThreads(projectId, threads)
  return { pathname: result.pathname, version: result.version }
}
