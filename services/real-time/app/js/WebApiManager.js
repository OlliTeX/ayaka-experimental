import { callbackify, callbackifyMultiResult } from '@overleaf/promise-utils'
import OError from '@overleaf/o-error'
import settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import Errors from './Errors.js'
import Path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  fetchJson,
  fetchNothing,
  RequestFailedError,
} from '@overleaf/fetch-utils'

const {
  CodedError,
  CorruptedJoinProjectResponseError,
  NotAuthorizedError,
  WebApiRequestFailedError,
} = Errors

// The client is answered only after this call, and resends after ten seconds
// without an answer, so this stays under that.
const COMMENT_LIFECYCLE_TIMEOUT_MS = 8_000

const MAX_WAIT_FOR_COMPILE_MS = 10 * 60_000
// web waits up to 15s on clsi for a build (REAL_TIME_WAIT_FOR_COMPILE_TIMEOUT_MS
// in web's CompileController.mjs) before it answers "pending"
const WAIT_FOR_COMPILE_REQUEST_TIMEOUT_MS = 15_000 + 5_000
const WAIT_FOR_COMPILE_ATTEMPTS = 5

async function waitForCompile(
  projectId,
  userId,
  remoteIp,
  buildId,
  compileGroup,
  compileBackendClass,
  clsiServerId,
  stateVersion,
  signal
) {
  const info = {
    projectId,
    userId,
    buildId,
    compileGroup,
    compileBackendClass,
    clsiServerId,
  }
  const url = new URL(settings.apis.web.url)
  url.pathname = Path.posix.join(
    'internal',
    'project',
    projectId,
    'build',
    buildId,
    'wait-for-compile'
  )
  const stopAt = performance.now() + MAX_WAIT_FOR_COMPILE_MS
  let nFailed = 0
  while (!signal.aborted && performance.now() < stopAt) {
    try {
      const body = await fetchJson(url, {
        method: 'POST',
        // web limits the waits of anonymous users by their IP
        json: {
          userId,
          remoteIp,
          compileGroup,
          compileBackendClass,
          clsiServerId,
          stateVersion,
        },
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(WAIT_FOR_COMPILE_REQUEST_TIMEOUT_MS),
        ]),
        basicAuth: {
          user: settings.apis.web.user,
          password: settings.apis.web.pass,
        },
      })
      if (body.status !== 'pending') return body
      // the editor hears at once of a change of the build; an editor that
      // sends no version waits for the build only
      if (
        stateVersion != null &&
        body.stateVersion != null &&
        body.stateVersion !== stateVersion
      ) {
        return body
      }
      nFailed = 0
    } catch (err) {
      if (signal.aborted) break // the client left
      nFailed++
      // web turned the wait away, or keeps failing: the client polls web
      if (
        (err instanceof RequestFailedError && err.response.status < 500) ||
        nFailed >= WAIT_FOR_COMPILE_ATTEMPTS
      ) {
        logger.warn({ err, ...info }, 'giving up waiting for compile')
        break
      }
      logger.warn({ err, ...info }, 'wait-for-compile failed, retrying')
      await sleep(nFailed * 1000, undefined, { signal }).catch(() => {})
    }
  }
  return { status: 'pending' }
}

async function joinProject(projectId, user) {
  const userId = user._id
  logger.debug({ projectId, userId }, 'sending join project request to web')
  const url = new URL(settings.apis.web.url)
  url.pathname = Path.posix.join('project', projectId, 'join')
  let data
  try {
    data = await fetchJson(url, {
      method: 'POST',
      basicAuth: {
        user: settings.apis.web.user,
        password: settings.apis.web.pass,
      },
      json: {
        userId,
        anonymousAccessToken: user.anonymousAccessToken,
      },
    })
  } catch (error) {
    if (error instanceof RequestFailedError) {
      if (error.response.status === 429) {
        throw new CodedError(
          'rate-limit hit when joining project',
          'TooManyRequests'
        )
      } else if (error.response.status === 403) {
        throw new NotAuthorizedError()
      } else if (error.response.status === 404) {
        throw new CodedError('project not found', 'ProjectNotFound')
      }
      throw new WebApiRequestFailedError(error.response.status)
    }
    throw OError.tag(error, 'join project request failed')
  }
  if (!(data && data.project)) {
    throw new CorruptedJoinProjectResponseError()
  }
  const userMetadata = {
    isRestrictedUser: data.isRestrictedUser,
    isTokenMember: data.isTokenMember,
    isInvitedMember: data.isInvitedMember,
    isLinkSharingMember: data.isLinkSharingMember,
  }
  // Kept beside `project` rather than in it: `project` is forwarded to the
  // browser, and the history id is not the client's business.
  const projectHistory = {
    historyId: data.historyId,
    otMigrationStage: data.otMigrationStage ?? 0,
  }
  return {
    project: data.project,
    privilegeLevel: data.privilegeLevel,
    userMetadata,
    projectHistory,
  }
}

/**
 * Tell web which comments a change resolved, reopened or deleted, so it can record
 * each action everywhere outside the document: the thread's chat metadata, the
 * other connected clients, and the module hooks. One request per change, however
 * many comments it touched; web records the actions in the order given.
 *
 * @param {string} projectId
 * @param {string} userId
 * @param {Array<{threadId: string, action: 'resolve' | 'reopen' | 'delete'}>} actions
 * @param {string | null} [changeId] the change they came in, where it has an identity
 */
async function notifyCommentLifecycleActions(
  projectId,
  userId,
  actions,
  changeId
) {
  const url = new URL(settings.apis.web.url)
  url.pathname = Path.posix.join(
    'project',
    projectId,
    'thread-lifecycle-actions'
  )

  await fetchNothing(url, {
    method: 'POST',
    basicAuth: {
      user: settings.apis.web.user,
      password: settings.apis.web.pass,
    },
    json: { userId, actions, ...(changeId && { changeId }) },
    signal: AbortSignal.timeout(COMMENT_LIFECYCLE_TIMEOUT_MS),
  })
}

export default {
  waitForCompile: callbackify(waitForCompile),
  joinProject: callbackifyMultiResult(joinProject, [
    'project',
    'privilegeLevel',
    'userMetadata',
    'projectHistory',
  ]),
  promises: {
    joinProject,
    notifyNextcloud(projectId, event, clientId) {
      const url = new URL(settings.apis.web.url)
      url.pathname = Path.posix.join('project', projectId, 'nextcloud', event)
      return fetchNothing(url, {
        method: 'POST',
        ...(clientId && { json: { clientId } }),
        basicAuth: {
          user: settings.apis.web.user,
          password: settings.apis.web.pass,
        },
        signal: AbortSignal.timeout(5000),
      })
    },
    notifyCommentLifecycleActions,
    waitForCompile,
  },
}
