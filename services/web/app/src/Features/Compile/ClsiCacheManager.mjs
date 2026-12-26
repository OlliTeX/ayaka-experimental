import Path from 'node:path'
import _ from 'lodash'
import { NotFoundError, ResourceGoneError } from '../Errors/Errors.js'
import ClsiCacheHandler from './ClsiCacheHandler.mjs'
import DocumentUpdaterHandler from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import UserGetter from '../User/UserGetter.mjs'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import { fetchJson, RequestFailedError } from '@overleaf/fetch-utils'
import Metrics from '@overleaf/metrics'
import Features from '../../infrastructure/Features.mjs'
import ClsiManager from './ClsiManager.mjs'
import Crypto from 'node:crypto'
import ClsiCookieManagerFactory from './ClsiCookieManager.mjs'
import { ObjectId } from '../../infrastructure/mongodb.mjs'
import historyClient from '../History/HistoryV1Client.mjs'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'

/**
 * @import { RawSnapshot } from '@overleaf/editor-core/lib/types'
 */

const ClsiCookieManager = ClsiCookieManagerFactory(
  Settings.apis.clsi?.backendGroupName
)

/**
 * Get what a cached build is checked against: the project's compile settings,
 * and either its last update time or, if its file tree is in history, its
 * history version. Edits to such projects bypass mongo and the document
 * updater, so their last update time is not reliable.
 *
 * @param {string} projectId
 * @param {AbortSignal} [signal]
 * @return {Promise<{lastUpdated: Date|undefined, historyVersion: number|undefined,
 *   imageName: string|undefined, compiler: string}>}
 */
async function getProjectCompileState(projectId, signal) {
  const project = await ProjectGetter.promises.getProject(projectId, {
    lastUpdated: 1,
    imageName: 1,
    compiler: 1,
    'overleaf.history.id': 1,
    'overleaf.history.otMigrationStage': 1,
  })
  if (!project) {
    throw new NotFoundError('project not found', { projectId })
  }
  const {
    lastUpdated: lastUpdatedInMongo,
    imageName: fullImageName,
    compiler,
  } = project
  // fullImageName is unset for projects outside SaaS (no
  // Settings.currentImageName to default from on creation)
  const imageName = fullImageName ? Path.basename(fullImageName) : undefined

  if (fileTreeIsInHistory(project)) {
    const { version } = await historyClient.getHeadVersion(
      project.overleaf.history.id.toString(),
      { signal }
    )
    return {
      lastUpdated: undefined,
      historyVersion: version,
      imageName,
      compiler,
    }
  }

  const lastUpdatedInRedis =
    await DocumentUpdaterHandler.promises.getProjectLastUpdatedAt(projectId)
  return {
    lastUpdated:
      lastUpdatedInRedis > lastUpdatedInMongo
        ? lastUpdatedInRedis
        : lastUpdatedInMongo,
    historyVersion: undefined,
    imageName,
    compiler,
  }
}

/**
 * Get the most recent build and metadata
 *
 * Internal: internal metadata; External: fine to send to user as-is.
 *
 * @param projectId
 * @param userId
 * @param filename
 * @param signal
 * @return {Promise<{internal: {location: string, imageName: string|undefined, compiler: string, historyVersion: number|undefined}, external: {zone: string, shard: string, isUpToDate: boolean, lastUpdated: Date|undefined, size: number, allFiles: string[]}}>}
 */
async function getLatestBuildFromCache(projectId, userId, filename, signal) {
  const [
    {
      location,
      lastModified: lastCompiled,
      historyVersion: compiledAtVersion,
      zone,
      shard,
      size,
      allFiles,
    },
    { lastUpdated, historyVersion, imageName, compiler },
  ] = await Promise.all([
    ClsiCacheHandler.getLatestOutputFile(projectId, userId, filename, signal),
    getProjectCompileState(projectId, signal),
  ])

  // A build without a recorded version is never up to date for a project
  // with its file tree in history.
  const isUpToDate =
    historyVersion === undefined
      ? lastCompiled >= lastUpdated
      : compiledAtVersion === historyVersion

  return {
    internal: {
      location,
      imageName,
      compiler,
      historyVersion,
    },
    external: {
      isUpToDate,
      lastUpdated,
      size,
      // Hide history snapshot from frontend
      allFiles: allFiles.filter(f => f !== 'history-resync.json.gz'),
      shard,
      zone,
    },
  }
}

class MetaFileExpiredError extends NotFoundError {}

async function getLatestCompileResult(projectId, userId) {
  const signal = AbortSignal.timeout(15_000)
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await tryGetLatestCompileResult(projectId, userId, signal)
    } catch (err) {
      if (err instanceof MetaFileExpiredError) {
        continue
      }
      throw err
    }
  }
  throw new NotFoundError()
}

async function tryGetLatestCompileResult(projectId, userId, signal) {
  const {
    internal: { location: metaLocation, imageName, compiler },
    external: {
      isUpToDate,
      allFiles,
      zone,
      shard: clsiCacheShard,
      size: jsonSize,
    },
  } = await getLatestBuildFromCache(
    projectId,
    userId,
    'output.overleaf.json',
    signal
  )
  if (!isUpToDate) throw new ResourceGoneError()

  let meta
  try {
    meta = await fetchJson(metaLocation, {
      signal: AbortSignal.timeout(5 * 1000),
    })
  } catch (err) {
    if (err instanceof RequestFailedError && err.response.status === 404) {
      throw new MetaFileExpiredError(
        'build expired between listing and reading'
      )
    }
    throw err
  }
  Metrics.count('clsi_cache_egress', jsonSize, 1, {
    path: ClsiCacheHandler.getEgressLabel('output.overleaf.json'),
  })

  const [, editorId, buildId] = metaLocation.match(
    /\/build\/([a-f0-9-]+?)-([a-f0-9]+-[a-f0-9]+)\//
  )
  const {
    ranges,
    contentId,
    clsiServerId,
    compileGroup,
    size,
    options,
    stats,
    timings,
  } = meta

  if (options.imageName !== imageName || options.compiler !== compiler) {
    throw new ResourceGoneError()
  }

  let baseURL = `/project/${projectId}`
  if (userId) {
    baseURL += `/user/${userId}`
  }

  const outputFiles = allFiles
    .filter(path => path !== 'output.overleaf.json' && path !== 'output.tar.gz')
    .map(path => {
      const f = {
        url: `${baseURL}/build/${editorId}-${buildId}/output/${path}`,
        downloadURL: `/download/project/${projectId}/build/${editorId}-${buildId}/output/cached/${path}`,
        build: buildId,
        path,
        type: path.split('.').pop(),
      }
      if (path === 'output.pdf') {
        Object.assign(f, {
          size,
          editorId,
        })
        if (clsiServerId !== clsiCacheShard) {
          // Enable PDF caching and attempt to download from VM first.
          // (clsi VMs do not have the editorId in the path on disk, omit it).
          Object.assign(f, {
            url: `${baseURL}/build/${buildId}/output/output.pdf`,
            ranges,
            contentId,
          })
        }
      }
      return f
    })

  return {
    allFiles,
    zone,
    outputFiles,
    compileGroup,
    clsiServerId,
    clsiCacheShard,
    options,
    stats,
    timings,
  }
}

/**
 * Collect metadata and prepare the clsi-cache for the given project.
 *
 * Returns true when downloaded; false when download failed; undefined when
 * disabled for env/user;
 *
 * @param projectId
 * @param userId
 * @param sourceProjectId
 * @param templateVersionId
 * @param imageName
 * @param historyVersion - this project's history version, if its file tree is
 *   in history, to record on the copied build
 * @return {Promise<boolean|undefined>}
 */
async function prepareClsiCache(
  projectId,
  userId,
  { sourceProjectId, templateVersionId, imageName, historyVersion }
) {
  if (!Features.hasFeature('saas')) return undefined
  const features = await UserGetter.promises.getUserFeatures(userId)
  if (features.compileGroup !== 'priority') return undefined

  const signal = AbortSignal.timeout(ClsiCacheHandler.TIMEOUT)
  let lastUpdated, sourceHistoryVersion
  let shard = _.shuffle(Settings.apis.clsiCache.instances)[0].shard
  if (sourceProjectId) {
    try {
      ;({
        external: { lastUpdated, shard },
        internal: { historyVersion: sourceHistoryVersion },
      } = await getLatestBuildFromCache(
        sourceProjectId,
        userId,
        'output.tar.gz',
        signal
      ))
    } catch (err) {
      if (err instanceof NotFoundError) return false // nothing cached yet
      throw err
    }
  }
  try {
    await ClsiCacheHandler.prepareCacheSource(projectId, userId, {
      sourceProjectId,
      templateVersionId,
      imageName,
      shard,
      lastUpdated,
      sourceHistoryVersion,
      historyVersion,
      signal,
    })
  } catch (err) {
    if (err instanceof NotFoundError) return false // nothing cached yet/expired.
    throw err
  }
  return true
}

/**
 * Build the createTemplateClsiCache inputs for a project with its file tree
 * in mongo.
 *
 * @param {any} project
 * @param {{fileEntries: any[], docEntries: any[]}} entries
 * @return {{rawSnapshot: RawSnapshot, rootResourcePath: string}}
 */
function templateCompileInputsFromEntities(
  project,
  { fileEntries, docEntries }
) {
  const rawSnapshot = {
    files: Object.fromEntries(
      docEntries
        .map(doc => [doc.path.replace(/^\//, ''), { content: doc.docLines }])
        .concat(
          fileEntries.map(file => [
            file.path.replace(/^\//, ''),
            { hash: file.file.hash, byteLength: 0 /* stub */ },
          ])
        )
    ),
  }
  let rootResourcePath
  for (const doc of docEntries) {
    if (project.rootDoc_id.equals(doc.doc._id)) {
      rootResourcePath = doc.path.replace(/^\//, '')
      break
    }
  }
  return { rawSnapshot, rootResourcePath }
}

/**
 * @param {object} opts
 * @param {string} opts.templateVersionId
 * @param {any} opts.project
 * @param {RawSnapshot} opts.rawSnapshot
 * @param {string} opts.rootResourcePath
 */
async function createTemplateClsiCache({
  templateVersionId,
  project,
  rawSnapshot,
  rootResourcePath,
}) {
  const compileGroup = Settings.defaultFeatures.compileGroup
  const compileBackendClass = Settings.apis.clsi.submissionCompileBackendClass
  const submissionId = new ObjectId().toString()
  const editorId = Crypto.randomUUID()
  const historyId = project.overleaf.history.id
  const globalBlobs = new Set()
  ClsiManager.collectGlobalBlobsFromRawSnapshot(rawSnapshot, globalBlobs)
  const options = {
    editorId,
    compileGroup,
    compileBackendClass,
    timeout: 60,
    syncType: 'history-full',
    compileFromClsiCache: false,
    populateClsiCache: true,
    enablePdfCaching: false,
    pdfCachingMinChunkSize: 0,
    metricsPath: 'clsi-cache-template',
    rootResourcePath,
    historyId,
    rawSnapshot,
    rawChangeOperations: [],
    globalBlobs: Array.from(globalBlobs),
    // Trigger a full sync
    baseHistoryVersion: Date.now(),
  }
  const req = ClsiManager._finaliseRequest(
    submissionId,
    options,
    project,
    [],
    []
  )
  let clsiServerId = await ClsiCookieManager.promises.getServerId(
    submissionId,
    null,
    compileGroup,
    compileBackendClass
  )
  const { imageName } = project
  try {
    let status, buildId, clsiCacheShard
    ;({ status, buildId, clsiCacheShard, clsiServerId } =
      await ClsiManager.promises.sendExternalRequest(
        submissionId,
        req,
        options
      ))
    if (status !== 'success') {
      logger.warn(
        { status, templateVersionId, imageName },
        'compiling template failed'
      )
      return
    }
    if (!clsiCacheShard) {
      // The circuit breaker tripped for all clsi -> clsi-cache shards. Try again later.
      return
    }
    await ClsiCacheHandler.exportSubmissionAsTemplate(
      clsiCacheShard,
      submissionId,
      editorId + '-' + buildId,
      templateVersionId,
      imageName
    )
  } finally {
    await ClsiManager.promises.deleteAuxFiles(
      submissionId,
      null,
      options,
      clsiServerId
    )
  }
}

export default {
  getLatestBuildFromCache,
  getLatestCompileResult,
  prepareClsiCache,
  templateCompileInputsFromEntities,
  createTemplateClsiCache,
}
