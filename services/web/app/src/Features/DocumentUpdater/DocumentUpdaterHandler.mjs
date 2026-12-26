import OError from '@overleaf/o-error'
import settings from '@overleaf/settings'
import {
  fetchJson,
  fetchNothing,
  fetchString,
  RequestFailedError,
} from '@overleaf/fetch-utils'
import _ from 'lodash'
import logger from '@overleaf/logger'
import { callbackifyAll } from '@overleaf/promise-utils'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import Errors from '../Errors/Errors.js'
import Modules from '../../infrastructure/Modules.mjs'

const REQUEST_TIMEOUT_MS = 30 * 1000
const RESYNC_TIMEOUT_MS = 6 * 60 * 1000
const BASE_URL = settings.apis.documentupdater.url

async function getProjectLastUpdatedAt(projectId) {
  const body = await fetchJson(
    `${BASE_URL}/project/${projectId}/last_updated_at`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
  )
  return body.lastUpdatedAt != null ? new Date(body.lastUpdatedAt) : null
}

async function getProjectRanges(projectId) {
  const { docs } = await fetchJson(`${BASE_URL}/project/${projectId}/ranges`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return docs
}

/**
 * @param {string} projectId
 */
async function flushProjectToMongo(projectId) {
  await fetchNothing(`${BASE_URL}/project/${projectId}/flush`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

async function flushMultipleProjectsToMongo(projectIds) {
  for (const projectId of projectIds) {
    await flushProjectToMongo(projectId)
  }
}

/**
 * @param {string} projectId
 */
async function flushProjectToMongoAndDelete(projectId) {
  await fetchNothing(`${BASE_URL}/project/${projectId}`, {
    method: 'DELETE',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

/**
 * @param {string} projectId
 * @param {string} docId
 */
async function flushDocToMongo(projectId, docId) {
  await fetchNothing(`${BASE_URL}/project/${projectId}/doc/${docId}/flush`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

async function deleteDoc(projectId, docId, ignoreFlushErrors = false) {
  const url = new URL(`${BASE_URL}/project/${projectId}/doc/${docId}`)
  if (ignoreFlushErrors) {
    url.searchParams.set('ignore_flush_errors', 'true')
  }
  await fetchNothing(url, {
    method: 'DELETE',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

async function getComment(projectId, docId, commentId) {
  const comment = await fetchJson(
    `${BASE_URL}/project/${projectId}/doc/${docId}/comment/${commentId}`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }
  )
  return comment
}

async function getDocument(projectId, docId, fromVersion) {
  const url = new URL(`${BASE_URL}/project/${projectId}/doc/${docId}`)
  url.searchParams.set('fromVersion', fromVersion)
  const doc = await fetchJson(url, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return {
    lines: doc.lines,
    version: doc.version,
    ranges: doc.ranges,
    ops: doc.ops,
  }
}

async function setDocument(
  projectId,
  docId,
  userId,
  docLines,
  source,
  trackChanges = false
) {
  const maybeJson = await fetchString(
    `${BASE_URL}/project/${projectId}/doc/${docId}`,
    {
      method: 'POST',
      json: {
        lines: docLines,
        source,
        user_id: userId,
        trackChanges,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )

  // The set document endpoint sometimes returns json and sometimes just an
  // empty response
  try {
    const { rev, modified } = JSON.parse(maybeJson)
    return { rev, modified }
  } catch (_err) {
    return undefined
  }
}

/**
 * Turns document-updater's "this write would take the doc past its size limit"
 * response into an error callers can tell apart from a failed request, so that
 * they can report it to the user rather than as a server error.
 */
function handleDocTooLargeError(err, projectId, docId) {
  if (err instanceof RequestFailedError && err.response.status === 422) {
    let code, limit
    try {
      ;({ code, limit } = JSON.parse(err.body))
    } catch {
      // Not the payload this understands, so it is not a size rejection.
    }
    if (code === 'file_too_large') {
      throw new Errors.FileTooLargeError('doc would become too large', {
        projectId,
        docId,
        limit,
      }).withCause(err)
    }
  }
  throw err
}

async function appendToDocument(
  projectId,
  docId,
  userId,
  lines,
  source,
  trackChanges = false
) {
  let maybeJson
  try {
    maybeJson = await fetchString(
      `${BASE_URL}/project/${projectId}/doc/${docId}/append`,
      {
        method: 'POST',
        json: {
          lines,
          source,
          user_id: userId,
          trackChanges,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch (err) {
    handleDocTooLargeError(err, projectId, docId)
  }

  // The append to document endpoint sometimes returns json and sometimes just an
  // empty response
  try {
    const { rev, modified } = JSON.parse(maybeJson)
    return { rev, modified }
  } catch (_err) {
    return undefined
  }
}

/**
 * Adds the entries `bibtex` declares to the end of a .bib doc, renaming any
 * whose citation key the doc already uses.
 *
 * @returns {Promise<{ keys: string[] }>} the key each added entry ended up with
 */
async function addBibtexEntries(
  projectId,
  docId,
  userId,
  bibtex,
  source,
  trackChanges = false
) {
  try {
    return await fetchJson(
      `${BASE_URL}/project/${projectId}/doc/${docId}/add-bibtex-entries`,
      {
        method: 'POST',
        json: {
          bibtex,
          source,
          user_id: userId,
          trackChanges,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch (err) {
    handleDocTooLargeError(err, projectId, docId)
  }
}

function handleEditBibtexEntryError(err, projectId, docId) {
  if (err instanceof RequestFailedError && err.response.status === 422) {
    let code
    try {
      ;({ code } = JSON.parse(err.body))
    } catch {
      // Not the payload this understands, so it is not a size rejection.
    }
    if (code === 'duplicate_citation_key') {
      throw new Errors.DuplicateCitationKeyError(
        'new key already exists in doc',
        {
          projectId,
          docId,
        }
      ).withCause(err)
    }
    handleDocTooLargeError(err, projectId, docId)
  }
  throw err
}

async function editBibtexEntry(
  projectId,
  docId,
  userId,
  oldKey,
  bibtex,
  source,
  trackChanges = false
) {
  try {
    return await fetchJson(
      `${BASE_URL}/project/${projectId}/doc/${docId}/edit-bibtex-entry`,
      {
        method: 'POST',
        json: {
          oldKey,
          bibtex,
          source,
          user_id: userId,
          trackChanges,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch (err) {
    logger.info({ err, projectId, docId }, 'error editing bibtex entry')
    handleEditBibtexEntryError(err, projectId, docId)
  }
}

async function deleteBibtexEntries(
  projectId,
  docId,
  userId,
  keys,
  source,
  trackChanges = false
) {
  return await fetchJson(
    `${BASE_URL}/project/${projectId}/doc/${docId}/delete-bibtex-entries`,
    {
      method: 'POST',
      json: {
        keys,
        source,
        user_id: userId,
        trackChanges,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )
}

/**
 * Applies `edits` to a doc in order, each replacing `oldText` with `newText`:
 * the only match, or every match when `replaceAll` is set. Nothing is written
 * if any edit fails. Document-updater reads and writes the doc under its
 * lock, so a concurrent edit is never overwritten.
 *
 * @param {Array<{oldText: string, newText: string, replaceAll?: boolean}>} edits
 * @returns {Promise<{ replacements: number }>} the total number of matches
 *   replaced
 */
async function replaceInDocument(
  projectId,
  docId,
  userId,
  edits,
  source,
  trackChanges = false
) {
  try {
    return await fetchJson(
      `${BASE_URL}/project/${projectId}/doc/${docId}/replace`,
      {
        method: 'POST',
        json: {
          edits,
          source,
          user_id: userId,
          trackChanges,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch (err) {
    handleTextMatchError(err, projectId, docId)
    handleDocTooLargeError(err, projectId, docId)
  }
}

function handleTextMatchError(err, projectId, docId) {
  if (err instanceof RequestFailedError && err.response.status === 422) {
    let code, matches, edit
    try {
      ;({ code, matches, edit } = JSON.parse(err.body))
    } catch {
      return
    }
    if (code === 'text_match') {
      throw new Errors.DocTextMatchError('text does not match exactly once', {
        projectId,
        docId,
        matches,
        edit,
      }).withCause(err)
    }
  }
}

/**
 * Replaces a doc's content with `lines` if the doc is still at `version`.
 * Document-updater compares the version under its lock, so a change made
 * since the caller read the doc is never overwritten.
 *
 * @returns {Promise<{ version: number }>} the doc's version after the change
 */
async function setDocumentIfVersion(
  projectId,
  docId,
  userId,
  { lines, version },
  source,
  trackChanges = false
) {
  try {
    return await fetchJson(
      `${BASE_URL}/project/${projectId}/doc/${docId}/set-if-version`,
      {
        method: 'POST',
        json: {
          lines,
          version,
          source,
          user_id: userId,
          trackChanges,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    )
  } catch (err) {
    handleVersionMismatchError(err, projectId, docId)
    handleDocTooLargeError(err, projectId, docId)
  }
}

function handleVersionMismatchError(err, projectId, docId) {
  if (err instanceof RequestFailedError && err.response.status === 409) {
    let code, version
    try {
      ;({ code, version } = JSON.parse(err.body))
    } catch {
      return
    }
    if (code === 'version_mismatch') {
      throw new Errors.DocVersionMismatchError(
        'doc is not at the expected version',
        { projectId, docId, version }
      ).withCause(err)
    }
  }
}

async function getProjectDocsIfMatch(projectId, projectStateHash) {
  // If the project state hasn't changed, we can get all the latest
  // docs from redis via the docupdater. Otherwise we will need to
  // fall back to getting them from mongo.
  const url = new URL(`${BASE_URL}/project/${projectId}/get_and_flush_if_old`)
  url.searchParams.set('state', projectStateHash)

  let docs
  try {
    docs = await fetchJson(url, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (err) {
    if (err instanceof RequestFailedError && err.response.status === 409) {
      // HTTP response code "409 Conflict"
      // Docupdater has checked the projectStateHash and found that
      // it has changed. This means that the docs currently in redis
      // aren't the only change to the project and the full set of
      // docs/files should be retreived from docstore/filestore
      // instead.
      return undefined
    } else {
      throw err
    }
  }
  return docs
}

async function clearProjectState(projectId) {
  await fetchNothing(`${BASE_URL}/project/${projectId}/clearState`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

/**
 * @param {string} projectId
 * @param {string} docId
 * @param {string[]} changeIds
 * @param {string} userId
 */
async function acceptChanges(projectId, docId, changeIds, userId) {
  const { changeContributors, previews } = await fetchJson(
    `${BASE_URL}/project/${projectId}/doc/${docId}/change/accept`,
    {
      method: 'POST',
      json: { change_ids: changeIds },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )
  await Modules.promises.hooks.fire(
    'changesAccepted',
    projectId,
    docId,
    userId,
    changeContributors,
    previews
  )
}

/**
 * @param {string} projectId
 * @param {string} docId
 * @param {string} threadId
 * @param {string} userId
 */
async function resolveThread(projectId, docId, threadId, userId) {
  await fetchNothing(
    `${BASE_URL}/project/${projectId}/doc/${docId}/comment/${threadId}/resolve`,
    {
      method: 'POST',
      json: { user_id: userId },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )
}

/**
 * @param {string} projectId
 * @param {string} docId
 * @param {string} threadId
 * @param {string} userId
 */
async function reopenThread(projectId, docId, threadId, userId) {
  await fetchNothing(
    `${BASE_URL}/project/${projectId}/doc/${docId}/comment/${threadId}/reopen`,
    {
      method: 'POST',
      json: { user_id: userId },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )
}

async function deleteThread(projectId, docId, threadId, userId) {
  await fetchNothing(
    `${BASE_URL}/project/${projectId}/doc/${docId}/comment/${threadId}`,
    {
      method: 'DELETE',
      json: { user_id: userId },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }
  )
}

async function resyncProjectHistory(
  projectId,
  projectHistoryId,
  docs,
  files,
  opts
) {
  docs = docs.map(doc => ({
    doc: doc.doc._id,
    path: doc.path,
  }))
  // Files without a hash likely do not have a blob. Abort.
  for (const { file } of files) {
    if (!file.hash) {
      throw new OError('found file with missing hash', { projectId, file })
    }
  }
  files = files.map(file => ({
    file: file.file._id,
    path: file.path,
    _hash: file.file.hash,
    // project-history's strict add-file predicate requires a truthy
    // createdBlob (or a url); the blob for these files was PUT into
    // history-v1 by FileStoreHandler._uploadToHistory at upload time.
    createdBlob: true,
    metadata: buildFileMetadataForHistory(file.file),
  }))

  const body = { docs, files, projectHistoryId }
  if (opts.historyRangesMigration) {
    body.historyRangesMigration = opts.historyRangesMigration
  }
  if (opts.resyncProjectStructureOnly) {
    body.resyncProjectStructureOnly = opts.resyncProjectStructureOnly
  }
  await fetchNothing(`${BASE_URL}/project/${projectId}/history/resync`, {
    json: body,
    method: 'POST',
    signal: AbortSignal.timeout(RESYNC_TIMEOUT_MS), // allow 6 minutes for resync
  })
}

/**
 * Block a project from being loaded in docupdater
 *
 * @param {string} projectId
 */
async function blockProject(projectId) {
  const body = await fetchJson(`${BASE_URL}/project/${projectId}/block`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return body.blocked
}

/**
 * Unblock a previously blocked project
 *
 * @param {string} projectId
 */
async function unblockProject(projectId) {
  const body = await fetchJson(`${BASE_URL}/project/${projectId}/unblock`, {
    method: 'POST',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return body.wasBlocked
}

/**
 * Sends a change to a project's file tree to document-updater.
 */
export async function updateProjectStructure(
  projectId,
  projectHistoryId,
  userId,
  changes,
  source
) {
  if (
    settings.apis.project_history == null ||
    !settings.apis.project_history.sendProjectStructureOps
  ) {
    return
  }

  const project = await ProjectGetter.promises.getProjectWithoutLock(
    projectId,
    { overleaf: true }
  )
  const historyRangesSupport = _.get(
    project,
    'overleaf.history.rangesSupportEnabled',
    false
  )
  const {
    deletes: docDeletes,
    adds: docAdds,
    renames: docRenames,
  } = _getUpdates('doc', changes.oldDocs, changes.newDocs, historyRangesSupport)
  for (const newEntity of changes.newFiles || []) {
    if (!newEntity.file.hash) {
      // Files without a hash likely do not have a blob. Abort.
      throw new OError('found file with missing hash', { newEntity })
    }
  }
  const {
    deletes: fileDeletes,
    adds: fileAdds,
    renames: fileRenames,
  } = _getUpdates(
    'file',
    changes.oldFiles,
    changes.newFiles,
    historyRangesSupport
  )
  const updates = [].concat(
    docDeletes,
    fileDeletes,
    docAdds,
    fileAdds,
    docRenames,
    fileRenames
  )
  const projectVersion =
    changes && changes.newProject && changes.newProject.version

  if (updates.length < 1) {
    return
  }

  if (projectVersion == null) {
    logger.warn(
      { projectId, changes, projectVersion },
      'did not receive project version in changes'
    )
    throw new Error('did not receive project version in changes')
  }

  await fetchNothing(`${BASE_URL}/project/${projectId}`, {
    method: 'POST',
    json: {
      updates,
      userId,
      version: projectVersion,
      projectHistoryId,
      source,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
}

function _getUpdates(
  entityType,
  oldEntities,
  newEntities,
  historyRangesSupport
) {
  if (!oldEntities) {
    oldEntities = []
  }
  if (!newEntities) {
    newEntities = []
  }
  const deletes = []
  const adds = []
  const renames = []

  const oldEntitiesHash = _.keyBy(oldEntities, entity =>
    entity[entityType]._id.toString()
  )
  const newEntitiesHash = _.keyBy(newEntities, entity =>
    entity[entityType]._id.toString()
  )

  // Send deletes before adds (and renames) to keep a 1:1 mapping between
  // paths and ids
  //
  // When a file is replaced, we first delete the old file and then add the
  // new file. If the 'add' operation is sent to project history before the
  // 'delete' then we would have two files with the same path at that point
  // in time.
  for (const id in oldEntitiesHash) {
    const oldEntity = oldEntitiesHash[id]
    const newEntity = newEntitiesHash[id]

    if (newEntity == null) {
      // entity deleted
      deletes.push({
        type: `rename-${entityType}`,
        id,
        pathname: oldEntity.path,
        newPathname: '',
      })
    }
  }
  for (const id in newEntitiesHash) {
    const newEntity = newEntitiesHash[id]
    const oldEntity = oldEntitiesHash[id]

    if (oldEntity == null) {
      // entity added
      if (entityType === 'doc') {
        adds.push({
          type: 'add-doc',
          id,
          pathname: newEntity.path,
          docLines: newEntity.docLines,
          ranges: newEntity.ranges,
          historyRangesSupport,
        })
      } else {
        adds.push({
          type: 'add-file',
          id,
          pathname: newEntity.path,
          hash: newEntity.file.hash,
          metadata: buildFileMetadataForHistory(newEntity.file),
          // project-history's strict add-file predicate
          // (UpdateTranslator._isAddFileUpdate) only accepts an add-file
          // update with a truthy createdBlob or a url; the blob itself was
          // PUT into history-v1 by FileStoreHandler._uploadToHistory, and
          // project-history verifies it via _checkBlobExists before using
          // update.hash. Without this flag every file addition died with
          // UpdateWithUnknownFormatError (500 on flush/resync/delete).
          createdBlob: true,
        })
      }
    } else if (newEntity.path !== oldEntity.path) {
      // entity renamed
      renames.push({
        type: `rename-${entityType}`,
        id,
        pathname: oldEntity.path,
        newPathname: newEntity.path,
      })
    }
  }

  return { deletes, adds, renames }
}

function buildFileMetadataForHistory(file) {
  if (!file?.linkedFileData) return undefined

  const metadata = {
    // Files do not have a created at timestamp in the history.
    // For cloned projects, the importedAt timestamp needs to remain untouched.
    // Record the timestamp in the metadata blob to keep everything self-contained.
    importedAt: file.created,
    ...file.linkedFileData,
  }
  if (metadata.provider === 'project_output_file') {
    // The build-id and clsi-server-id are only used for downloading file.
    // Omit them from history as they are not useful in the future.
    delete metadata.build_id
    delete metadata.clsiServerId
  }
  return metadata
}

const DocumentUpdaterHandler = {
  flushProjectToMongo,
  flushMultipleProjectsToMongo,
  flushProjectToMongoAndDelete,
  flushDocToMongo,
  deleteDoc,
  getComment,
  getDocument,
  getProjectLastUpdatedAt,
  getProjectRanges,
  setDocument,
  appendToDocument,
  addBibtexEntries,
  editBibtexEntry,
  deleteBibtexEntries,
  replaceInDocument,
  setDocumentIfVersion,
  getProjectDocsIfMatch,
  clearProjectState,
  acceptChanges,
  resolveThread,
  reopenThread,
  deleteThread,
  resyncProjectHistory,
  blockProject,
  unblockProject,
}

export default {
  ...callbackifyAll(DocumentUpdaterHandler, {
    multiResult: {
      getDocument: ['lines', 'version', 'ranges', 'ops'],
    },
  }),
  promises: DocumentUpdaterHandler,
}
