// @ts-check

import { fetchJson, fetchNothing } from '@overleaf/fetch-utils'

import settings from '@overleaf/settings'
import OError from '@overleaf/o-error'
import { callbackify } from 'node:util'

/**
 * @param {any} projectId
 * @param {any} threadId
 */
async function getThread(projectId, threadId) {
  return await fetchJson(chatApiUrl(`/project/${projectId}/thread/${threadId}`))
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} messageId
 */
async function getThreadMessage(projectId, threadId, messageId) {
  return await fetchJson(
    chatApiUrl(`/project/${projectId}/thread/${threadId}/messages/${messageId}`)
  )
}

/**
 * @param {any} projectId
 */
async function getThreads(projectId) {
  return await fetchJson(chatApiUrl(`/project/${projectId}/threads`))
}

/**
 * @param {any} projectId
 */
async function destroyProject(projectId) {
  await fetchNothing(chatApiUrl(`/project/${projectId}`), { method: 'DELETE' })
}

/**
 * @param {any} projectId
 * @param {any} userId
 * @param {any} content
 */
async function sendGlobalMessage(projectId, userId, content) {
  const message = await fetchJson(
    chatApiUrl(`/project/${projectId}/messages`),
    {
      method: 'POST',
      json: { user_id: userId, content },
    }
  )
  return message
}

/**
 * @param {any} projectId
 * @param {any} limit
 * @param {any} before
 */
async function getGlobalMessages(projectId, limit, before) {
  const url = chatApiUrl(`/project/${projectId}/messages`)
  if (limit != null) {
    url.searchParams.set('limit', limit)
  }
  if (before != null) {
    url.searchParams.set('before', before)
  }

  return await fetchJson(url)
}

/**
 * @param {any} projectId
 * @param {any} messageId
 */
async function getGlobalMessage(projectId, messageId) {
  return await fetchJson(
    chatApiUrl(`/project/${projectId}/messages/${messageId}`)
  )
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} userId
 * @param {any} content
 */
async function sendComment(projectId, threadId, userId, content) {
  const comment = await fetchJson(
    chatApiUrl(`/project/${projectId}/thread/${threadId}/messages`),
    {
      method: 'POST',
      json: { user_id: userId, content },
    }
  )
  return comment
}

/**
 * A message under an id its client minted, which it may send again. Rejects where
 * chat refuses it: 410 for a thread or message deleted since, 409 for an id another
 * message has.
 *
 * @param {string} projectId
 * @param {string} threadId
 * @param {string} userId
 * @param {string} content
 * @param {string} id
 * @return {Promise<any>} the message as chat stored it first
 */
async function sendCommentOnce(projectId, threadId, userId, content, id) {
  return await fetchJson(
    chatApiUrl(`/project/${projectId}/thread/${threadId}/messages`),
    {
      method: 'POST',
      json: { user_id: userId, content, id },
    }
  )
}

/**
 * Whether the caller is the one to announce a message sent under a client's id.
 *
 * @param {string} projectId
 * @param {string} threadId
 * @param {string} messageId
 * @return {Promise<boolean>}
 */
async function claimCommentAnnouncement(projectId, threadId, messageId) {
  const { claimed } = await fetchJson(
    chatApiUrl(
      `/project/${projectId}/thread/${threadId}/messages/${messageId}/announce`
    ),
    { method: 'POST' }
  )
  return claimed
}

/**
 * @param {string} path
 * @param {string} [changeId] the change it came in, which chat applies once
 */
function lifecycleUrl(path, changeId) {
  const url = chatApiUrl(path)
  url.searchParams.set('report_change', '1')
  if (changeId) url.searchParams.set('change_id', changeId)
  return url
}

/**
 * @param {string} projectId
 * @param {string} threadId
 * @param {string} userId
 * @param {string} [changeId]
 * @return {Promise<boolean>} whether the thread was not resolved already
 */
async function resolveThreadReportingChange(
  projectId,
  threadId,
  userId,
  changeId
) {
  const { changed } = await fetchJson(
    lifecycleUrl(`/project/${projectId}/thread/${threadId}/resolve`, changeId),
    { method: 'POST', json: { user_id: userId } }
  )
  return changed
}

/**
 * @param {string} projectId
 * @param {string} threadId
 * @param {string} [changeId]
 * @return {Promise<boolean>} whether the thread was resolved
 */
async function reopenThreadReportingChange(projectId, threadId, changeId) {
  const { changed } = await fetchJson(
    lifecycleUrl(`/project/${projectId}/thread/${threadId}/reopen`, changeId),
    { method: 'POST' }
  )
  return changed
}

/**
 * @param {string} projectId
 * @param {string} threadId
 * @return {Promise<boolean>} whether the thread was there to delete
 */
async function deleteThreadReportingChange(projectId, threadId) {
  const { changed } = await fetchJson(
    lifecycleUrl(`/project/${projectId}/thread/${threadId}`),
    { method: 'DELETE' }
  )
  return changed
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} userId
 */
async function resolveThread(projectId, threadId, userId) {
  await fetchNothing(
    chatApiUrl(`/project/${projectId}/thread/${threadId}/resolve`),
    {
      method: 'POST',
      json: { user_id: userId },
    }
  )
}

/**
 * @param {any} projectId
 * @param {any} threadId
 */
async function reopenThread(projectId, threadId) {
  await fetchNothing(
    chatApiUrl(`/project/${projectId}/thread/${threadId}/reopen`),
    { method: 'POST' }
  )
}

/**
 * @param {any} projectId
 * @param {any} threadId
 */
async function deleteThread(projectId, threadId) {
  await fetchNothing(chatApiUrl(`/project/${projectId}/thread/${threadId}`), {
    method: 'DELETE',
  })
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} messageId
 * @param {any} userId
 * @param {any} content
 */
async function editMessage(projectId, threadId, messageId, userId, content) {
  await fetchNothing(
    chatApiUrl(
      `/project/${projectId}/thread/${threadId}/messages/${messageId}/edit`
    ),
    {
      method: 'POST',
      json: { content, userId },
    }
  )
}

/**
 * @param {any} projectId
 * @param {any} messageId
 * @param {any} userId
 * @param {any} content
 */
async function editGlobalMessage(projectId, messageId, userId, content) {
  await fetchNothing(
    chatApiUrl(`/project/${projectId}/messages/${messageId}/edit`),
    {
      method: 'POST',
      json: { content, userId },
    }
  )
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} messageId
 */
async function deleteMessage(projectId, threadId, messageId) {
  await fetchNothing(
    chatApiUrl(
      `/project/${projectId}/thread/${threadId}/messages/${messageId}`
    ),
    { method: 'DELETE' }
  )
}

/**
 * @param {any} projectId
 * @param {any} threadId
 * @param {any} userId
 * @param {any} messageId
 */
async function deleteUserMessage(projectId, threadId, userId, messageId) {
  await fetchNothing(
    chatApiUrl(
      `/project/${projectId}/thread/${threadId}/user/${userId}/messages/${messageId}`
    ),
    { method: 'DELETE' }
  )
}

/**
 * @param {any} projectId
 * @param {any} messageId
 */
async function deleteGlobalMessage(projectId, messageId) {
  await fetchNothing(
    chatApiUrl(`/project/${projectId}/messages/${messageId}`),
    { method: 'DELETE' }
  )
}

/**
 * @param {any} projectId
 */
async function getResolvedThreadIds(projectId) {
  const body = await fetchJson(
    chatApiUrl(`/project/${projectId}/resolved-thread-ids`)
  )
  return body.resolvedThreadIds
}

/**
 * @param {any} projectId
 * @param {any} threads
 */
async function duplicateCommentThreads(projectId, threads) {
  return await fetchJson(
    chatApiUrl(`/project/${projectId}/duplicate-comment-threads`),
    {
      method: 'POST',
      json: {
        threads,
      },
    }
  )
}

/**
 * @param {any} projectId
 * @param {any} threads
 */
async function generateThreadData(projectId, threads) {
  return await fetchJson(
    chatApiUrl(`/project/${projectId}/generate-thread-data`),
    {
      method: 'POST',
      json: { threads },
    }
  )
}

/**
 * @param {string} sourceProjectId
 * @param {string} targetProjectId
 * @return {Promise<void>}
 */
async function cloneCommentThreads(sourceProjectId, targetProjectId) {
  await fetchNothing(
    chatApiUrl(`/project/${sourceProjectId}/clone-comment-threads`),
    {
      method: 'POST',
      json: { targetProjectId },
    }
  )
}

/**
 * @param {string} path
 */
function chatApiUrl(path) {
  const url = new URL(settings.apis.chat.internal_url)
  url.pathname = path
  if (url.pathname !== path) {
    throw new OError('unsafe chat api path', { path })
  }
  return url
}

export default {
  getThread: callbackify(getThread),
  getThreadMessage: callbackify(getThreadMessage),
  getThreads: callbackify(getThreads),
  destroyProject: callbackify(destroyProject),
  sendGlobalMessage: callbackify(sendGlobalMessage),
  getGlobalMessages: callbackify(getGlobalMessages),
  getGlobalMessage: callbackify(getGlobalMessage),
  sendComment: callbackify(sendComment),
  resolveThread: callbackify(resolveThread),
  reopenThread: callbackify(reopenThread),
  deleteThread: callbackify(deleteThread),
  editMessage: callbackify(editMessage),
  editGlobalMessage: callbackify(editGlobalMessage),
  deleteMessage: callbackify(deleteMessage),
  deleteUserMessage: callbackify(deleteUserMessage),
  deleteGlobalMessage: callbackify(deleteGlobalMessage),
  getResolvedThreadIds: callbackify(getResolvedThreadIds),
  duplicateCommentThreads: callbackify(duplicateCommentThreads),
  generateThreadData: callbackify(generateThreadData),
  promises: {
    getThread,
    getThreadMessage,
    getThreads,
    destroyProject,
    sendGlobalMessage,
    getGlobalMessages,
    getGlobalMessage,
    sendComment,
    sendCommentOnce,
    claimCommentAnnouncement,
    resolveThread,
    resolveThreadReportingChange,
    reopenThread,
    reopenThreadReportingChange,
    deleteThread,
    deleteThreadReportingChange,
    editMessage,
    editGlobalMessage,
    deleteMessage,
    deleteUserMessage,
    deleteGlobalMessage,
    getResolvedThreadIds,
    duplicateCommentThreads,
    generateThreadData,
    cloneCommentThreads,
  },
}
