import mongodb from 'mongodb-legacy'
import _ from 'lodash'
import { callbackify } from 'node:util'
import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import Path from 'node:path'
import { fetchNothing } from '@overleaf/fetch-utils'
import settings from '@overleaf/settings'
import _Modules from '../../infrastructure/Modules.mjs'
import CollaboratorsGetterModule from '../Collaborators/CollaboratorsGetter.mjs'
import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import UserGetterModule from '../User/UserGetter.mjs'

const { promises: UserGetter } = UserGetterModule
const { promises: CollaboratorsGetter } = CollaboratorsGetterModule

const { ObjectId } = mongodb

const tpdsUrl = _.get(settings, ['apis', 'thirdPartyDataStore', 'url'])

// Syncing a whole project from the history system takes much longer than
// replaying a single entity update, so ask the TPDS for more time than its
// default request timeout of 180s.
const PROJECT_SYNC_TIMEOUT_MS = 570 * 1000

// Project names "." and ".." are valid, but the Dropbox paths built below
// would collapse them onto the parent folder, so such projects are not synced.
function isUnsyncableProjectName(projectName) {
  return projectName === '.' || projectName === '..'
}

async function addDoc(params) {
  metrics.inc('tpds.add-doc')
  const { projectId, path, docId, projectName, rev, folderId } = params

  const streamOrigin =
    settings.apis.docstore.pubUrl +
    Path.join(`/project/${projectId}`, `/doc/${docId}`, '/raw')

  await addEntity({
    projectId,
    path,
    projectName,
    rev,
    folderId,
    streamOrigin,
    entityId: docId,
    entityType: 'doc',
  })
}

async function addEntity(params) {
  const {
    projectId,
    path,
    projectName,
    rev,
    folderId,
    streamOrigin,
    streamFallback,
    entityId,
    entityType,
  } = params
  if (isUnsyncableProjectName(projectName)) return

  const { userIds, otMigrationStage } = await getProjectSyncTargets(projectId)

  if (otMigrationStage >= HISTORY_FILE_TREE_STAGE) {
    await syncProjectForUsers(projectId, userIds)
    return
  }

  for (const userId of userIds) {
    const job = {
      method: 'post',
      headers: {
        'x-entity-id': entityId,
        // Sent as a string, since that is what a header carries either way
        ...(rev != null ? { 'x-entity-rev': String(rev) } : {}),
        'x-entity-type': entityType,
        'x-folder-id': folderId,
        'x-project-id': projectId,
      },
      uri: buildTpdsUrl(userId, projectName, path),
      title: 'addFile',
      streamOrigin,
      streamFallback,
    }

    await enqueue(userId, 'pipeStreamFrom', job)
  }
}

async function addFile(params) {
  metrics.inc('tpds.add-file')
  const {
    projectId,
    historyId,
    fileId,
    hash,
    path,
    projectName,
    rev,
    folderId,
  } = params
  await addEntity({
    projectId,
    path,
    projectName,
    rev,
    folderId,
    // Go through project-history to avoid the need for handling history-v1 authentication.
    streamOrigin: `${settings.apis.project_history.url}/project/${historyId}/blob/${hash}`,
    entityId: fileId,
    entityType: 'file',
  })
}

function buildMovePaths(params) {
  if (params.newProjectName) {
    return {
      startPath: Path.join('/', params.projectName, '/'),
      endPath: Path.join('/', params.newProjectName, '/'),
    }
  } else {
    return {
      startPath: Path.join('/', params.projectName, '/', params.startPath),
      endPath: Path.join('/', params.projectName, '/', params.endPath),
    }
  }
}

function buildTpdsUrl(userId, projectName, filePath) {
  const projectPath = encodeURIComponent(Path.join(projectName, '/', filePath))
  return `${tpdsUrl}/user/${userId}/entity/${projectPath}`
}

async function deleteEntity(params) {
  metrics.inc('tpds.delete-entity')
  const {
    projectId,
    path,
    projectName,
    entityId,
    entityType,
    subtreeEntityIds,
  } = params
  if (isUnsyncableProjectName(projectName)) return

  const { userIds, otMigrationStage } = await getProjectSyncTargets(projectId)

  if (otMigrationStage >= HISTORY_FILE_TREE_STAGE) {
    await syncProjectForUsers(projectId, userIds)
    return
  }

  for (const userId of userIds) {
    const job = {
      method: 'delete',
      headers: {
        'x-entity-id': entityId,
        'x-entity-type': entityType,
        'x-project-id': projectId,
      },
      uri: buildTpdsUrl(userId, projectName, path),
      // We're sending a body with the DELETE request. This is unconventional,
      // but Express does handle it on the other side. Ideally, this operation
      // would be moved to a POST endpoint.
      json: { subtreeEntityIds },
      title: 'deleteEntity',
    }

    await enqueue(userId, 'standardHttpRequest', job)
  }
}

async function createProject(params) {
  if (!tpdsUrl) return // Overleaf Community Edition/Server Pro

  const { projectId, projectName, userId } = params
  if (isUnsyncableProjectName(projectName)) return

  const job = {
    method: 'post',
    headers: {
      'x-project-id': projectId,
    },
    uri: Path.join(
      tpdsUrl,
      'user',
      userId.toString(),
      'project',
      'new',
      encodeURIComponent(projectName)
    ),
    title: 'createProject',
  }

  await enqueue(userId, 'standardHttpRequest', job)
}

async function enqueue(group, method, job) {
  const enqueueBaseUrl = _.get(settings, ['apis', 'thirdPartyDataStore', 'url'])
  if (!enqueueBaseUrl) {
    return
  }
  try {
    const url = new URL('/enqueue/web_to_tpds_http_requests', enqueueBaseUrl)
    await fetchNothing(url, {
      method: 'POST',
      json: { group, job, method },
      signal: AbortSignal.timeout(5 * 1000),
    })
  } catch (err) {
    // log error and continue
    logger.error({ err, group, job, method }, 'error enqueueing tpds job')
  }
}

async function getProjectUsersIds(projectId) {
  // get the owner and directly invited members (not token or workspace
  // members). project owner will always be the first entry in the list.
  const userIds = await CollaboratorsGetter.getInvitedMemberIds(projectId)
  // filter invited users to only return those with dropbox linked
  const dropboxUsers = await UserGetter.getUsers(
    {
      _id: { $in: userIds.map(id => new ObjectId(id)) },
      'dropbox.access_token.uid': { $ne: null },
    },
    {
      _id: 1,
    }
  )
  const dropboxUserIds = dropboxUsers.map(user => user._id)
  return dropboxUserIds
}

/**
 * Get the ids of the project members with Dropbox linked, along with the
 * project's OT migration stage.
 *
 * From HISTORY_FILE_TREE_STAGE on the history system is the source of truth for
 * the project contents, so senders enqueue one project sync per user.
 */
async function getProjectSyncTargets(projectId) {
  const userIds = await getProjectUsersIds(projectId)
  if (userIds.length === 0) {
    // There is nothing to enqueue, skip looking up the project.
    return { userIds, otMigrationStage: 0 }
  }
  const project = await ProjectGetter.promises.getProject(projectId, {
    'overleaf.history.otMigrationStage': 1,
  })
  return {
    userIds,
    otMigrationStage: project?.overleaf?.history?.otMigrationStage ?? 0,
  }
}

async function moveEntity(params) {
  metrics.inc('tpds.move-entity')
  const { projectId, rev, entityId, entityType, folderId } = params
  if (
    isUnsyncableProjectName(params.projectName) ||
    isUnsyncableProjectName(params.newProjectName)
  ) {
    return
  }

  const { userIds, otMigrationStage } = await getProjectSyncTargets(projectId)

  // Renaming a project renames the Dropbox folder, which is not represented in
  // the history, so project renames keep using the move job at every stage.
  if (otMigrationStage >= HISTORY_FILE_TREE_STAGE && !params.newProjectName) {
    await syncProjectForUsers(projectId, userIds)
    return
  }

  const { endPath, startPath } = buildMovePaths(params)

  for (const userId of userIds) {
    const headers = {
      'x-project-id': projectId,
    }
    if (rev != null) {
      // Sent as a string, since that is what a header carries either way
      headers['x-entity-rev'] = String(rev)
    }
    if (entityId != null) {
      headers['x-entity-id'] = entityId
    }
    if (entityType != null) {
      headers['x-entity-type'] = entityType
    }
    if (folderId != null) {
      headers['x-folder-id'] = folderId
    }
    const job = {
      method: 'put',
      title: 'moveEntity',
      uri: `${tpdsUrl}/user/${userId}/entity`,
      headers,
      json: {
        user_id: userId,
        endPath,
        startPath,
      },
    }

    await enqueue(userId, 'standardHttpRequest', job)
  }
}

async function pollDropboxForUser(userId) {
  metrics.inc('tpds.poll-dropbox')

  const job = {
    method: 'post',
    uri: `${tpdsUrl}/user/poll`,
    json: {
      user_ids: [userId],
    },
  }

  // Queue poll requests in the user queue along with file updates, in order
  // to avoid race conditions between polling and updates.
  await enqueue(userId, 'standardHttpRequest', job)
}

async function syncProject(params) {
  const { projectId } = params

  const userIds = await getProjectUsersIds(projectId)
  await syncProjectForUsers(projectId, userIds)
}

async function syncProjectForUsers(projectId, userIds) {
  metrics.inc('tpds.sync-project')

  for (const userId of userIds) {
    const job = {
      method: 'post',
      uri: `${tpdsUrl}/user/${userId}/project/${projectId}/sync/dropbox`,
      title: 'syncProject',
      timeout: PROJECT_SYNC_TIMEOUT_MS,
    }

    await enqueue(userId, 'standardHttpRequest', job)
  }
}

const TpdsUpdateSender = {
  addDoc: callbackify(addDoc),
  addEntity: callbackify(addEntity),
  addFile: callbackify(addFile),
  deleteEntity: callbackify(deleteEntity),
  createProject: callbackify(createProject),
  enqueue: callbackify(enqueue),
  moveEntity: callbackify(moveEntity),
  pollDropboxForUser: callbackify(pollDropboxForUser),
  syncProject: callbackify(syncProject),
  promises: {
    addDoc,
    addEntity,
    addFile,
    deleteEntity,
    createProject,
    enqueue,
    moveEntity,
    pollDropboxForUser,
    syncProject,
  },
}

export default TpdsUpdateSender
