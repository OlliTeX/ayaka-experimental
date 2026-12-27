import fsPromises from 'node:fs/promises'
import os from 'node:os'
import Path from 'node:path'
import { once } from 'node:events'
import { callbackify, isDeepStrictEqual } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import OError from '@overleaf/o-error'
import ResourceWriter from './ResourceWriter.js'
import LatexRunner from './LatexRunner.js'
import OutputFileFinder from './OutputFileFinder.js'
import OutputCacheManager from './OutputCacheManager.js'
import ClsiMetrics from './Metrics.js'
import DraftModeManager from './DraftModeManager.js'
import TikzManager from './TikzManager.js'
import LockManager from './LockManager.js'
import Errors from './Errors.js'
import CommandRunner from './CommandRunner.js'
import ContentCacheMetrics from './ContentCacheMetrics.js'
import SynctexOutputParser from './SynctexOutputParser.js'
import CLSICacheHandler from './CLSICacheHandler.js'
import StatsManager from './StatsManager.js'
import SafeReader from './SafeReader.js'
import LatexMetrics from './LatexMetrics.js'
import { callbackifyMultiResult } from '@overleaf/promise-utils'
import * as HistoryResourceWriter from './HistoryResourceWriter.js'
import Png2Pdf from './Png2Pdf.js'
import Modules from './Modules.js'
import * as CompileState from './CompileState.js'
import { SMOKE_TEST_PROJECT_ID } from './SmokeTestProject.js'

const { downloadLatestCompileCache, downloadOutputDotSynctexFromCompileCache } =
  CLSICacheHandler
const { emitPdfStats } = ContentCacheMetrics
const { enableLatexMkMetrics, addLatexFdbMetrics } = LatexMetrics
const { shouldSkipMetrics } = ClsiMetrics
const { getCompileName } = CompileState

const KNOWN_LATEXMK_RULES = new Set([
  'biber',
  'bibtex',
  'dvipdf',
  'latex',
  'lualatex',
  'makeindex',
  'pdflatex',
  'xdvipdfmx',
  'xelatex',
])

const LATEX_PASSES_RULES = new Set(['latex', 'lualatex', 'xelatex', 'pdflatex'])

function getCompileDir(projectId, userId) {
  return Path.join(Settings.path.compilesDir, getCompileName(projectId, userId))
}

function getOutputDir(projectId, userId) {
  return Path.join(Settings.path.outputDir, getCompileName(projectId, userId))
}

function getBuildDir(projectId, userId, buildId) {
  return Path.join(
    getOutputDir(projectId, userId),
    OutputCacheManager.CACHE_SUBDIR,
    buildId
  )
}

let lastSuccessfulCompileTimestamp = 0

function timeSinceLastSuccessfulCompile() {
  return Date.now() - lastSuccessfulCompileTimestamp
}

/**
 * What an async compile builds: the version of the project and the options
 * of the compile. Null for a sync compile, which joins no build.
 */
function getBuild(request) {
  if (!request.async) return null
  const {
    async: _async,
    buildId: _buildId,
    editorId: _editorId,
    metricsOpts: _metricsOpts,
    asyncContext: _asyncContext,
    compileFromClsiCache: _compileFromClsiCache,
    syncType: _syncType,
    syncState: _syncState,
    baseHistoryVersion,
    rawSnapshot: _rawSnapshot,
    rawChangeOperations,
    globalBlobs: _globalBlobs,
    ...options
  } = request
  return JSON.parse(
    JSON.stringify({
      ...options,
      historyVersion: baseHistoryVersion + rawChangeOperations.length,
    })
  )
}

// An async compile that finds the lock of a build of the same version and
// options joins that build: it answers pending with its id. The build saves
// an answer, also when it fails to sync.
async function joinSameBuild(request, build) {
  const compileDir = getCompileDir(request.project_id, request.user_id)
  const lock = LockManager.getExistingLock(compileDir)
  if (!isDeepStrictEqual(lock?.build, build)) return null
  // a stopped build does not run
  if (lock.runState === 'stopped') return null
  return {
    status: 'pending',
    buildId: lock.buildId,
    baseHistoryVersion: build.historyVersion,
    stateVersion: lock.stateVersion,
  }
}

// The answer of a compile that got the saved answer of a build
function answerWithBuild(answer, buildId, baseHistoryVersion, stats, timings) {
  Object.assign(stats, answer.stats)
  Object.assign(timings, answer.timings)
  return {
    status: answer.status,
    outputFiles: answer.outputFiles,
    buildId,
    baseHistoryVersion: answer.baseHistoryVersion ?? baseHistoryVersion,
    clsiCacheShard: answer.clsiCacheShard,
    first: answer.first,
    asyncContext: answer.asyncContext,
    stateVersion: answer.stateVersion,
  }
}

// Wait until the build is done, or the signal aborted
async function waitForBuild(projectId, userId, buildId, signal, stateVersion) {
  let answer
  do {
    answer = await waitForCompile(
      projectId,
      userId,
      buildId,
      signal,
      stateVersion
    )
    stateVersion = answer.stateVersion
  } while (answer.status === 'pending' && !signal.aborted)
  return answer
}

async function doCompileWithLock(request, stats, timings, signal) {
  const result = await compileOrJoinBuild(request, stats, timings, signal)
  if (result.status !== 'pending') return result
  return await waitForFastBuild(request, result, stats, timings, signal)
}

// An async compile waits a little for its build: a build that is done by then
// answers the compile, sparing the caller the waits for it.
async function waitForFastBuild(request, pending, stats, timings, signal) {
  const timeoutMs = Settings.asyncCompileInitialWaitMs
  if (!(timeoutMs > 0)) return pending
  const { buildId, baseHistoryVersion, stateVersion } = pending
  const answer = await waitForBuild(
    request.project_id,
    request.user_id,
    buildId,
    AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    stateVersion
  )
  return answerWithBuild(answer, buildId, baseHistoryVersion, stats, timings)
}

async function compileOrJoinBuild(request, stats, timings, signal) {
  const compileDir = getCompileDir(request.project_id, request.user_id)
  const build = getBuild(request)
  const lockOptions = {
    isSmokeTest: request.project_id === SMOKE_TEST_PROJECT_ID,
    loadFactor: CommandRunner.computeLoadFactor(request),
  }
  // prevent simultaneous compiles; a compile that finds the lock can join
  // only a build that saves its answer
  let lock
  try {
    lock = await LockManager.acquire(compileDir, lockOptions)
  } catch (error) {
    if (!build || !(error instanceof Errors.AlreadyCompilingError)) throw error
    const answer = await joinSameBuild(request, build)
    if (answer) return answer
    if (signal.aborted) throw error
    // compile, unless a build holds the lock
    lock = await LockManager.acquire(compileDir, lockOptions)
  }
  // a build saves its answer, for the compiles that join it
  if (build) Object.assign(lock, { buildId: request.buildId, build })
  let prepared
  try {
    // Create the dir under the lock, a cleanup may have removed it meanwhile.
    request.isInitialCompile =
      (await fsPromises.mkdir(compileDir, { recursive: true })) === compileDir
    // The sandbox container runs as Settings.clsi.docker.user (default
    // 'tex', uid 1000), which need not be CLSI's uid (33 in the monolith
    // image); with CapDrop:['ALL'] even root loses the DAC override, so a
    // 0755 dir owned by CLSI rejects the sandbox user ("Cannot write file
    // 'output.aux'"). 0777 keeps every sandbox user able to write it.
    await fsPromises.chmod(compileDir, 0o777)
    prepared = await prepareCompile(request, stats, timings)
  } catch (error) {
    try {
      // for the compiles that joined the build, as for its caller
      const missingUpdates = error instanceof Errors.MissingUpdatesError
      await saveAsyncCompileResponse({
        lock,
        request,
        status: missingUpdates ? 'missing-updates' : 'error',
        baseHistoryVersion: missingUpdates
          ? error.info.baseHistoryVersion
          : undefined,
        stats,
        timings,
        outputFiles: [],
      })
    } catch (err) {
      logger.warn({ err, buildId: request.buildId }, 'failed to save answer')
    } finally {
      releaseLock(request, lock)
    }
    throw error
  }
  const finished = startCompile(request, stats, timings, prepared, lock)
  if (!request.async) {
    return await finished
  }
  // nothing awaits the run: log a failure to finish it, the waiter then
  // finds the build expired
  finished.catch(err => {
    logger.error(
      {
        err,
        projectId: request.project_id,
        userId: request.user_id,
        buildId: request.buildId,
      },
      'failed to finish an async compile'
    )
  })
  return {
    status: 'pending',
    buildId: request.buildId,
    baseHistoryVersion: prepared.baseHistoryVersion,
    stateVersion: lock.stateVersion,
  }
}

function releaseLock(request, lock) {
  // The compile dir ages from its last use, the end of the compile.
  CompileState.recordUse(getCompileName(request.project_id, request.user_id))
  lock.release()
}

/**
 * Once the files are on disk, wait for a run slot, compile, and release the
 * lock. Under high load, a compile waits for its run.
 */
async function startCompile(request, stats, timings, prepared, lock) {
  try {
    const queuedAt = Date.now()
    // for tests: the build waits for this long, as under high load, unless
    // stopped
    if (request.waitOverrideMs > 0 && lock.runState === 'syncing') {
      await Promise.race([
        sleep(request.waitOverrideMs),
        once(lock, 'stateChanged'),
      ])
    }
    const runs = await lock.queueToRun()
    timings.waitToRun = Date.now() - queuedAt
    if (runs) {
      return await finishCompile(request, stats, timings, prepared, lock)
    }
    // stopped before it ran
    await _emitMetrics(request, 'terminated', stats, timings)
    await saveAsyncCompileResponse({
      lock,
      request,
      status: 'terminated',
      stats,
      timings,
      outputFiles: [],
    })
    const { baseHistoryVersion } = prepared
    return { status: 'terminated', outputFiles: [], baseHistoryVersion }
  } finally {
    releaseLock(request, lock)
  }
}

async function prepareCompile(request, stats, timings) {
  const { project_id: projectId, user_id: userId } = request
  const compileDir = getCompileDir(request.project_id, request.user_id)

  const e2eCompileStart = Date.now()

  if (request.isInitialCompile) {
    stats.isInitialCompile = 1
    request.metricsOpts.compile = 'initial'
    if (request.compileFromClsiCache) {
      try {
        if (await downloadLatestCompileCache(projectId, userId, compileDir)) {
          stats.restoredClsiCache = 1
          request.metricsOpts.compile = 'from-clsi-cache'
        }
      } catch (err) {
        logger.warn(
          { err, projectId, userId },
          'failed to populate compile dir from cache'
        )
      }
    }
  } else {
    request.metricsOpts.compile = 'recompile'
  }

  const syncStart = Date.now()
  logger.debug(
    { projectId: request.project_id, userId: request.user_id },
    'syncing resources to disk'
  )

  let resourceList, baseHistoryVersion
  try {
    if (request.isCompileFromHistory) {
      ;({ resourceList, baseHistoryVersion } =
        await HistoryResourceWriter.syncResourcesToDisk(
          projectId,
          userId,
          request,
          compileDir,
          timings,
          stats
        ))
    } else {
      // NOTE: resourceList is insecure, it should only be used to exclude files from the output list
      resourceList = await ResourceWriter.promises.syncResourcesToDisk(
        request,
        compileDir
      )

      // apply a series of file modifications/creations for draft mode and tikz
      if (request.draft) {
        await DraftModeManager.promises.injectDraftMode(
          Path.join(compileDir, request.rootResourcePath)
        )
      }

      const needsMainFile = await TikzManager.promises.checkMainFile(
        compileDir,
        request.rootResourcePath,
        resourceList
      )
      if (needsMainFile) {
        await TikzManager.promises.injectOutputFile(
          compileDir,
          request.rootResourcePath
        )
      }
    }
  } catch (error) {
    if (error instanceof Errors.FilesOutOfSyncError) {
      OError.tag(error, 'files out of sync, please retry', {
        projectId: request.project_id,
        userId: request.user_id,
      })
    } else {
      OError.tag(error, 'error writing resources to disk', {
        projectId: request.project_id,
        userId: request.user_id,
      })
    }
    throw error
  }
  // a compile may wait to run after the sync
  timings.sync = Date.now() - syncStart
  logger.debug(
    {
      projectId: request.project_id,
      userId: request.user_id,
      timeTaken: timings.sync,
    },
    'written files to disk'
  )
  return {
    compileDir,
    resourceList,
    e2eCompileStart,
    baseHistoryVersion,
  }
}

async function finishCompile(request, stats, timings, prepared, lock) {
  const { baseHistoryVersion } = prepared
  let status, error, outputFiles, buildId
  try {
    ;({ status, outputFiles, buildId } = await runCompile(
      request,
      stats,
      timings,
      prepared
    ))
  } catch (err) {
    error = err.message
    if (err?.code === 'EPIPE') {
      // docker returns EPIPE when shutting down
      status = 'unavailable'
    } else if (err?.terminated) {
      status = 'terminated'
    } else if (err?.validate) {
      status = `validation-${err.validate}`
    } else if (err?.timedout) {
      status = 'timedout'
      logger.debug(
        { err, projectId: request.project_id },
        'timeout running compile'
      )
    } else {
      status = 'error'
      logger.error(
        { err, projectId: request.project_id },
        'error running compile'
      )
    }
    outputFiles = err.outputFiles || []
    buildId = err.buildId
  }

  if (status === 'success') {
    lastSuccessfulCompileTimestamp = Date.now()
  }

  let clsiCacheShard
  if (status === 'success' && request.editorId && request.populateClsiCache) {
    let cacheOptions
    try {
      cacheOptions = Modules.applySync(
        'compileCacheOptions',
        {
          compiler: request.compiler,
          draft: request.draft,
          png2pdf: request.png2pdf,
          imageName: request.imageName
            ? Path.basename(request.imageName)
            : undefined,
          rootResourcePath: request.rootResourcePath,
          stopOnFirstError: request.stopOnFirstError,
          baseHistoryVersion,
        },
        { request }
      )
    } catch (err) {
      // the cache is best effort: don't fail a finished compile
      logger.error(
        { err, projectId: request.project_id },
        'failed to compute CLSI cache options'
      )
    }
    if (cacheOptions) {
      clsiCacheShard = CLSICacheHandler.notifyCLSICacheAboutBuild({
        projectId: request.project_id,
        userId: request.user_id,
        buildId: outputFiles[0].build,
        editorId: request.editorId,
        outputFiles,
        compileGroup: request.compileGroup,
        stats,
        timings,
        options: cacheOptions,
        metricsOpts: request.metricsOpts,
      })
    }
  }

  outputFiles = outputFiles.map(file => ({
    url:
      `${Settings.apis.clsi.downloadHost}/project/${request.project_id}` +
      (request.user_id != null ? `/user/${request.user_id}` : '') +
      `/build/${file.build}/output/${file.path}`,
    ...file,
  }))

  await saveAsyncCompileResponse({
    lock,
    request,
    status,
    stats,
    timings,
    outputFiles,
    clsiCacheShard,
  })

  return {
    status,
    error,
    outputFiles,
    buildId,
    baseHistoryVersion,
    clsiCacheShard,
  }
}

async function runCompile(
  request,
  stats,
  timings,
  { compileDir, resourceList, e2eCompileStart }
) {
  const { project_id: projectId, user_id: userId } = request

  await Modules.notify('compileStarting', {
    request,
    compileDir,
    compileName: getCompileName(projectId, userId),
  })

  // set up environment variables for chktex
  let env = {
    OVERLEAF_PROJECT_ID: request.project_id,
  }
  if (Settings.texliveOpenoutAny && Settings.texliveOpenoutAny !== '') {
    // override default texlive openout_any environment variable
    env.openout_any = Settings.texliveOpenoutAny
  }
  if (Settings.texliveMaxPrintLine && Settings.texliveMaxPrintLine !== '') {
    // override default texlive max_print_line environment variable
    env.max_print_line = Settings.texliveMaxPrintLine
  }
  // only run chktex on LaTeX files (not knitr .Rtex files or any others)
  const isLaTeXFile = request.rootResourcePath?.match(/\.tex$/i)
  if (request.check != null && isLaTeXFile) {
    env.CHKTEX_OPTIONS = '-nall -e9 -e10 -w15 -w16'
    env.CHKTEX_ULIMIT_OPTIONS = '-t 5 -v 64000'
    if (request.check === 'error') {
      env.CHKTEX_EXIT_ON_ERROR = 1
    }
    if (request.check === 'validate') {
      env.CHKTEX_VALIDATE = 1
    }
  }

  // the requested compile options may need a variant of the requested image,
  // which brings its own environment.
  const imageVariantSettings = await Modules.apply(
    'compileImage',
    { imageName: request.imageName, env: {} },
    { request }
  )
  request.runImageName = imageVariantSettings.imageName
  env = { ...env, ...imageVariantSettings.env }
  env = await Modules.apply('compileEnvironment', env, { request, compileDir })

  // Resolve bare image names (e.g. "texlive-full:2026.1") against the
  // configured registry prefix so Docker can find the image.
  request.imageName = _resolveImageName(request.imageName)

  const compileStart = Date.now()

  const compileName = getCompileName(request.project_id, request.user_id)

  // Record latexmk -time stats for a subset of users
  const recordPerformanceMetrics = StatsManager.sampleRequest(
    request,
    Settings.performanceLogSamplingPercentage
  )

  // Define a `latexmk` property on the stats object
  // to collect latexmk -time stats.
  enableLatexMkMetrics(stats)

  const latexOptions = await Modules.apply(
    'latexOptions',
    {
      directory: compileDir,
      mainFile: request.rootResourcePath,
      compiler: request.compiler,
      timeout: request.timeout,
      image: request.runImageName,
      flags: request.flags,
      environment: env,
      compileGroup: request.compileGroup,
      stopOnFirstError: request.stopOnFirstError,
      stats,
      timings,
    },
    { request, env }
  )

  try {
    try {
      await LatexRunner.promises.runLatex(compileName, latexOptions)
    } finally {
      timings.compile = Date.now() - compileStart
    }

    // We use errors to return the validation state. It would be nice to use a
    // more appropriate mechanism.
    if (request.check === 'validate') {
      const validationError = new Error('validation')
      validationError.validate = 'pass'
      throw validationError
    }
  } catch (originalError) {
    let error = originalError
    // request was for validation only
    if (request.check === 'validate' && !error.validate) {
      error = new Error('validation')
      error.validate = originalError.code ? 'fail' : 'pass'
    }

    // request was for compile, and failed on validation
    if (request.check === 'error' && originalError.message === 'exited') {
      error = new Error('compilation')
      error.validate = 'fail'
    }

    const { outputFiles, allEntries, entriesDir, buildId } =
      await _saveOutputFiles({
        request,
        compileDir,
        resourceList,
        stats,
        timings,
      })
    error.outputFiles = outputFiles // return output files so user can check logs
    error.buildId = buildId
    // Clear project if this compile was abruptly terminated
    if (error.terminated || error.timedout) {
      await clearProjectWithListing(
        request.project_id,
        request.user_id,
        allEntries,
        entriesDir
      )
    }

    if (!shouldSkipMetrics(request)) {
      const status = error.timedout
        ? 'timeout'
        : error.terminated
          ? 'terminated'
          : 'failure'
      await _emitMetrics(request, status, stats, timings)
    }
    throw error
  }

  // Record the PNGs this compile flagged as "slow" so the next sync can convert
  // them to PDFs (see HistoryResourceWriter).
  // todo: generated for every project for analytics, filter to only  request.png2pdf once rollout completes
  if (request.isCompileFromHistory && Png2Pdf.isEnabled()) {
    try {
      const slowPngs = stats.latexmk?.['latexmk-png-slow'] || []
      await HistoryResourceWriter.saveSlowPngList(
        Path.basename(compileDir),
        slowPngs
      )
    } catch (err) {
      logger.warn(
        { err, projectId, userId },
        'failed to save png2pdf slow-png list'
      )
    }
  }

  logger.debug(
    {
      projectId: request.project_id,
      userId: request.user_id,
      timeTaken: timings.compile,
      stats,
      timings,
    },
    'done compile'
  )

  const { outputFiles, buildId } = await _saveOutputFiles({
    request,
    compileDir,
    resourceList,
    stats,
    timings,
  })
  timings.compileE2E = Date.now() - e2eCompileStart

  const metricsStatus = stats['latexmk-errors'] ? 'error' : 'success'
  await _emitMetrics(request, metricsStatus, stats, timings)

  if (stats['pdf-size'] && !shouldSkipMetrics(request)) {
    emitPdfStats(stats, timings, request)
  }

  // Record compile performance for a subset of users
  if (recordPerformanceMetrics) {
    // Add fdb metrics if available
    try {
      const fdbFileContent = await _readFdbFile(compileDir)
      if (fdbFileContent) {
        addLatexFdbMetrics(fdbFileContent, stats)
      }
    } catch (err) {
      // ignore errors reading fdb file
      logger.warn(
        { err, projectId, userId },
        'error reading fdb file for performance metrics'
      )
    }

    const loadavg = typeof os.loadavg === 'function' ? os.loadavg() : undefined

    logger.info(
      {
        userId: request.user_id,
        projectId: request.project_id,
        timeTaken: timings.compile,
        clsiRequest: request,
        stats,
        timings,
        // explicitly include latexmk stats to bypass the non-enumerable property
        latexmk: stats.latexmk,
        loadavg1m: loadavg?.[0],
        loadavg5m: loadavg?.[1],
        loadavg15m: loadavg?.[2],
        samplingPercentage: Settings.performanceLogSamplingPercentage,
      },
      'sampled performance log'
    )
  }

  let status
  if (outputFiles.some(file => file.path === 'output.pdf' && file.size > 0)) {
    status = 'success'
  } else if (request.stopOnFirstError) {
    status = 'stopped-on-first-error'
  } else {
    status = 'failure'
    logger.warn(
      { projectId: request.project_id, outputFiles },
      'project failed to compile successfully, no output.pdf generated'
    )
  }

  // log an error if any core files are found
  if (outputFiles.some(file => file.path === 'core')) {
    logger.error(
      { projectId: request.project_id, outputFiles },
      'core file found in output'
    )
  }

  return { status, outputFiles, buildId }
}

async function _saveOutputFiles({
  request,
  compileDir,
  resourceList,
  stats,
  timings,
}) {
  const start = Date.now()
  const outputDir = getOutputDir(request.project_id, request.user_id)
  const computedCompileDir = await Modules.apply(
    'computedCompileDir',
    compileDir,
    {
      request,
      stats,
      compileName: getCompileName(request.project_id, request.user_id),
    }
  )

  const { outputFiles: rawOutputFiles, allEntries } =
    await OutputFileFinder.promises.findOutputFiles(
      resourceList,
      computedCompileDir
    )

  const { buildId, outputFiles: savedOutputFiles } =
    await OutputCacheManager.promises.saveOutputFiles(
      { request, stats, timings },
      rawOutputFiles,
      computedCompileDir,
      outputDir
    )
  const outputFiles = await Modules.apply(
    'outputFilesSaved',
    savedOutputFiles,
    {
      request,
      stats,
      buildId,
      buildDir: Path.join(outputDir, OutputCacheManager.CACHE_SUBDIR, buildId),
    }
  )

  timings.output = Date.now() - start
  // `allEntries` is relative to the directory the files were collected from
  // (`entriesDir`): the compile dir itself unless a module redirected the run
  return { outputFiles, allEntries, entriesDir: computedCompileDir, buildId }
}

// Set a maximum size for reading output.fdb_latexmk files
// This limit is chosen to prevent excessive memory usage and ensure performance,
// as fdb files are typically much smaller and only metrics are extracted from them.
const MAX_FDB_FILE_SIZE = 1024 * 1024 // 1 MB

async function _readFdbFile(compileDir) {
  const { result } = await SafeReader.promises.readFile(
    compileDir,
    'output.fdb_latexmk',
    MAX_FDB_FILE_SIZE,
    'utf8'
  )
  return result
}

async function stopCompile(projectId, userId) {
  const compileName = getCompileName(projectId, userId)
  const lock = LockManager.getExistingLock(getCompileDir(projectId, userId))
  if (lock) {
    // a build that waits to run stops without running
    lock.stopWaiting()
  } else {
    if (!LatexRunner.isRunning(compileName)) return
    logger.warn({ projectId, userId }, 'found running compile without lock')
  }
  await LatexRunner.promises.killLatex(compileName)
  while (lock && lock.runState !== 'released') {
    await once(lock, 'stateChanged')
  }
}

/**
 * @param {string} projectId
 * @param {string} userId
 * @param {string} buildId
 * @param {AbortSignal} signal ends the wait with a pending answer: as
 *   AbortSignal.timeout once the time is up, or once the caller left
 * @param {number} [stateVersion] the state of the build that the caller saw
 */
async function waitForCompile(
  projectId,
  userId,
  buildId,
  signal,
  stateVersion
) {
  const lock = LockManager.getExistingLock(getCompileDir(projectId, userId))
  let savedAnswer
  // a run that outlived its lock hangs: answer without waiting for it
  if (lock?.buildId === buildId && !lock.isExpired()) {
    // a caller that missed a change of the build hears of it at once
    if (stateVersion == null || stateVersion === lock.stateVersion) {
      try {
        await once(lock, 'stateChanged', { signal })
      } catch { /* ignored */ } // aborted: it answers pending
    }
    if (lock.runState !== 'released') {
      return { status: 'pending', stateVersion: lock.stateVersion }
    }
    savedAnswer = lock.answer
  }
  // the first answer is for a caller that is still there
  if (signal.aborted) return { status: 'pending' }
  let answer
  try {
    answer = JSON.parse(
      savedAnswer ??
        (await fsPromises.readFile(
          Path.join(
            getBuildDir(projectId, userId, buildId),
            OutputFileFinder.ASYNC_ANSWER_FILE
          ),
          'utf-8'
        ))
    )
  } catch (err) {
    // no answer, or a part of one that clsi stopped saving
    if (err.code === 'ENOENT' || err instanceof SyntaxError) {
      return { status: 'expired' }
    }
    throw err
  }
  answer.first = await markAnswerAsHandedOut(projectId, userId, buildId)
  return answer
}

async function markAnswerAsHandedOut(projectId, userId, buildId) {
  try {
    await fsPromises.writeFile(
      Path.join(
        getBuildDir(projectId, userId, buildId),
        OutputFileFinder.ASYNC_MARKER_FILE
      ),
      '',
      { flag: 'wx' }
    )
    return true
  } catch (err) {
    if (err.code !== 'EEXIST') {
      // better to record the build never than twice
      logger.warn(
        { err, projectId, userId, buildId },
        'failed to mark the answer of an async compile as handed out'
      )
    }
    return false
  }
}

async function saveAsyncCompileResponse({
  lock,
  request,
  status,
  baseHistoryVersion,
  stats,
  timings,
  outputFiles,
  clsiCacheShard,
}) {
  // only an async build can be waited for
  if (!request.async) return
  const {
    project_id: projectId,
    user_id: userId,
    buildId,
    asyncContext,
  } = request
  const answer = JSON.stringify({
    status,
    baseHistoryVersion,
    stats,
    timings,
    outputFiles,
    clsiCacheShard,
    outputUrlPrefix: Settings.apis.clsi.outputUrlPrefix,
    instanceType: Settings.apis.clsi.instanceType,
    asyncContext,
  })
  // the waits that see the run end read it from the lock, also when saving
  // it fails
  lock.answer = answer
  const buildDir = getBuildDir(projectId, userId, buildId)
  // a run that failed before saving its output has no build dir yet
  if (await fsPromises.mkdir(buildDir, { recursive: true })) {
    CompileState.addBuild(getCompileName(projectId, userId), buildId)
  }
  await fsPromises.writeFile(
    Path.join(buildDir, OutputFileFinder.ASYNC_ANSWER_FILE),
    answer,
    'utf-8'
  )
}

/**
 * @param {string} compileName
 * @param {number} lastUse as seen before removing the compile
 */
async function clearProject(compileName, lastUse) {
  const compileDir = Path.join(Settings.path.compilesDir, compileName)
  await fsPromises.rm(compileDir, { force: true, recursive: true })
  await Modules.notify('compileDirRemoved', { compileName })
  CompileState.clearUse(compileName, lastUse)
}

// Removes the listed entries of `directory`, the compile dir unless a module
// redirected the run to another directory (see computedCompileDir).  Only a
// listing of the compile dir clears the project: the files of a redirected run
// are all that is removed then, and the rest of the compile dir is left alone.
async function clearProjectWithListing(
  projectId,
  userId,
  allEntries,
  directory = getCompileDir(projectId, userId)
) {
  const compileDir = getCompileDir(projectId, userId)
  const clearsProject = directory === compileDir

  const exists = await _checkDirectory(directory)
  if (!exists) {
    // skip removal if no directory present
    return
  }

  for (const pathInProject of allEntries) {
    const path = Path.join(directory, pathInProject)
    if (path.endsWith('/')) {
      await fsPromises.rmdir(path)
    } else {
      await fsPromises.unlink(path)
    }
  }
  await fsPromises.rmdir(directory)
  if (clearsProject) {
    await Modules.notify('compileDirRemoved', {
      compileName: getCompileName(projectId, userId),
    })
  }
}

async function _checkDirectory(compileDir) {
  let stats
  try {
    stats = await fsPromises.lstat(compileDir)
  } catch (err) {
    if (err.code === 'ENOENT') {
      //  directory does not exist
      return false
    }
    OError.tag(err, 'error on stat of project directory for removal', {
      dir: compileDir,
    })
    throw err
  }
  if (!stats.isDirectory()) {
    throw new OError('project directory is not directory', {
      dir: compileDir,
      stats,
    })
  }
  return true
}

async function syncFromCode(projectId, userId, filename, line, column, opts) {
  // If LaTeX was run in a virtual environment, the file path that synctex expects
  // might not match the file path on the host. The .synctex.gz file however, will be accessed
  // wherever it is on the host.
  const syncContext = _resolveSyncContext(projectId, userId, opts)
  const { baseDir } = syncContext
  const inputFilePath = Path.join(baseDir, filename)

  // the positions of the source location in the named PDF of the build
  const viewPositions = async pdfName => {
    const command = [
      'synctex',
      'view',
      '-i',
      `${line}:${column}:${inputFilePath}`,
      '-o',
      Path.join(baseDir, pdfName),
    ]
    const { stdout, downloadedFromCache } = await _runSynctex(
      projectId,
      userId,
      command,
      opts,
      syncContext
    )
    logger.debug(
      { projectId, userId, filename, line, column, command, stdout },
      'synctex code output'
    )
    return {
      positions: SynctexOutputParser.parseViewOutput(stdout),
      downloadedFromCache,
    }
  }

  const output = await viewPositions('output.pdf')
  const codePositions = await Modules.apply(
    'syncFromCodePositions',
    output.positions,
    {
      directory: syncContext.directory,
      viewPositions: async pdfName => (await viewPositions(pdfName)).positions,
      logContext: { projectId, userId, filename, line },
    }
  )
  return { codePositions, downloadedFromCache: output.downloadedFromCache }
}

async function syncFromPdf(projectId, userId, page, h, v, opts) {
  const syncContext = _resolveSyncContext(projectId, userId, opts)
  const { baseDir } = syncContext
  const pdfFile = await Modules.apply('syncFromPdfFile', 'output.pdf', {
    directory: syncContext.directory,
    page,
  })
  const outputFilePath = `${baseDir}/${pdfFile}`
  const command = [
    'synctex',
    'edit',
    '-o',
    `${page}:${h}:${v}:${outputFilePath}`,
  ]
  const { stdout, downloadedFromCache } = await _runSynctex(
    projectId,
    userId,
    command,
    opts,
    syncContext
  )
  logger.debug({ projectId, userId, page, h, v, stdout }, 'synctex pdf output')
  return {
    pdfPositions: SynctexOutputParser.parseEditOutput(stdout, baseDir),
    downloadedFromCache,
  }
}

async function _checkFileExists(dir, filename) {
  try {
    await fsPromises.stat(dir)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Errors.NotFoundError('no output directory')
    }
    throw error
  }

  const file = Path.join(dir, filename)
  let stats
  try {
    stats = await fsPromises.stat(file)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Errors.NotFoundError('no output file')
    }
    throw error
  }
  if (!stats.isFile()) {
    throw new Error('not a file')
  }
}

// validates a sync request's options and works out where its synctex file
// lives: the build's output dir when the runner can work there, else the
// compile dir.  Has to run before the options reach a path or a hook.
function _resolveSyncContext(projectId, userId, opts) {
  const { imageName, editorId, buildId } = opts
  if (imageName && !_isImageNameAllowed(imageName)) {
    throw new Errors.InvalidParameter('invalid image')
  }
  if (editorId && !/^[a-f0-9-]+$/.test(editorId)) {
    throw new Errors.InvalidParameter('invalid editorId')
  }
  if (buildId && !OutputCacheManager.BUILD_REGEX.test(buildId)) {
    throw new Errors.InvalidParameter('invalid buildId')
  }
  const runInOutputDir = Boolean(
    buildId && CommandRunner.canRunSyncTeXInOutputDir()
  )
  const directory = runInOutputDir
    ? Path.join(
        getOutputDir(projectId, userId),
        OutputCacheManager.CACHE_SUBDIR,
        buildId
      )
    : getCompileDir(projectId, userId)
  const restoredBuildDir =
    runInOutputDir && editorId
      ? Path.join(
          Path.dirname(directory),
          OutputCacheManager.getRestoredBuildId(editorId, buildId)
        )
      : null
  const compileName = getCompileName(projectId, userId)
  return {
    directory,
    restoredBuildDir,
    runInOutputDir,
    baseDir: Settings.path.synctexBaseDir(compileName),
  }
}

async function _runSynctex(
  projectId,
  userId,
  command,
  opts,
  { directory, restoredBuildDir, runInOutputDir }
) {
  const { imageName, editorId, buildId, compileFromClsiCache } = opts

  const outputDir = getOutputDir(projectId, userId)
  const timeout = 60 * 1000 // increased to allow for large projects
  const compileName = getCompileName(projectId, userId)
  const compileGroup = runInOutputDir ? 'synctex-output' : 'synctex'
  const defaultImageName =
    Settings.clsi && Settings.clsi.docker && Settings.clsi.docker.image
  return await OutputCacheManager.promises.queueDirOperation(
    outputDir,
    /**
     * @return {Promise<{stdout: string, downloadedFromCache: boolean}>}
     */
    async () => {
      let downloadedFromCache = false
      try {
        try {
          await _checkFileExists(directory, 'output.synctex.gz')
        } catch (err) {
          if (!(err instanceof Errors.NotFoundError) || !restoredBuildDir) {
            throw err
          }
          await _checkFileExists(restoredBuildDir, 'output.synctex.gz')
          directory = restoredBuildDir
        }
        if (compileFromClsiCache) {
          try {
            await _checkFileExists(directory, 'output.log')
          } catch (err) {
            if (err instanceof Errors.NotFoundError) downloadedFromCache = true
          }
        }
      } catch (err) {
        if (
          err instanceof Errors.NotFoundError &&
          compileFromClsiCache &&
          editorId &&
          buildId
        ) {
          // Record the build or the compile before the download makes its
          // dir, for the disk cleanup to find what a failed download leaves.
          if (runInOutputDir) {
            directory = restoredBuildDir
            await OutputCacheManager.promises.addRestoredBuildUnqueued(
              outputDir,
              Path.basename(directory)
            )
          } else {
            CompileState.recordUse(compileName)
          }
          try {
            downloadedFromCache =
              await downloadOutputDotSynctexFromCompileCache(
                projectId,
                userId,
                editorId,
                buildId,
                directory
              )
          } catch (err) {
            logger.warn(
              { err, projectId, userId, editorId, buildId },
              'failed to download output.synctex.gz from clsi-cache'
            )
          }
          await _checkFileExists(directory, 'output.synctex.gz')
        } else {
          throw err
        }
      }
      try {
        const { stdout } = await CommandRunner.promises.run(
          compileName,
          command,
          directory,
          imageName || defaultImageName,
          timeout,
          {},
          compileGroup,
          null
        )
        return {
          stdout,
          downloadedFromCache,
        }
      } catch (error) {
        throw OError.tag(error, 'error running synctex', {
          command,
          projectId,
          userId,
        })
      }
    }
  )
}

async function _ensureWordcountDir(projectId, userId, filename, compileDir) {
  try {
    return (
      (await fsPromises.mkdir(compileDir, { recursive: true })) === compileDir
    )
  } catch (err) {
    throw OError.tag(err, 'error ensuring dir for wordcount', {
      projectId,
      userId,
      filename,
    })
  }
}

async function _syncResourcesForWordcount(
  projectId,
  userId,
  filename,
  compileDir,
  request
) {
  // Always write, rather than skipping when the root file is already there:
  // texcount reads every included file, so they all have to be current.
  const lock = await LockManager.acquire(compileDir)
  try {
    // Create the dir under the lock, a cleanup may have removed it meanwhile.
    const isNewCompileDir = await _ensureWordcountDir(
      projectId,
      userId,
      filename,
      compileDir
    )
    if (isNewCompileDir && request.compileFromClsiCache) {
      // We are bootstrapping the compile dir on this clsi. Restore the cached
      // outputs too, so the next compile does not start from scratch.
      try {
        await downloadLatestCompileCache(projectId, userId, compileDir)
      } catch (err) {
        logger.warn(
          { err, projectId, userId },
          'failed to populate compile dir from cache'
        )
      }
    }
    Metrics.inc('wordcount_sync_resources')
    if (request.isCompileFromHistory) {
      await HistoryResourceWriter.syncResourcesToDisk(
        projectId,
        userId,
        request,
        compileDir,
        {}, // timings
        {} // stats
      )
    } else {
      await ResourceWriter.promises.syncResourcesToDisk(request, compileDir)
    }
  } catch (err) {
    if (err instanceof Errors.MissingUpdatesError) throw err
    throw OError.tag(err, 'error syncing resources for wordcount', {
      projectId,
      userId,
      filename,
    })
  } finally {
    lock.release()
  }
}

async function wordcount(projectId, userId, filename, image, request) {
  logger.debug({ projectId, userId, filename, image }, 'running wordcount')
  const filePath = `$COMPILE_DIR/${filename}`
  const command = ['texcount', '-nocol', '-inc', filePath]
  const compileDir = getCompileDir(projectId, userId)
  const timeout = 60 * 1000
  const compileName = getCompileName(projectId, userId)
  const compileGroup = 'wordcount'

  if (image && !_isImageNameAllowed(image)) {
    throw new Errors.InvalidParameter('invalid image')
  }

  if (request) {
    await _syncResourcesForWordcount(
      projectId,
      userId,
      filename,
      compileDir,
      request
    )
  } else {
    await _ensureWordcountDir(projectId, userId, filename, compileDir)
  }

  try {
    const { stdout } = await CommandRunner.promises.run(
      compileName,
      command,
      compileDir,
      image,
      timeout,
      {},
      compileGroup,
      null
    )
    const results = _parseWordcountFromOutput(stdout)
    logger.debug(
      { projectId, userId, wordcount: results },
      'word count results'
    )
    return results
  } catch (err) {
    throw OError.tag(err, 'error reading word count output', {
      command,
      compileDir,
      projectId,
      userId,
    })
  }
}

function _parseWordcountFromOutput(output) {
  const results = {
    encode: '',
    textWords: 0,
    headWords: 0,
    outside: 0,
    headers: 0,
    elements: 0,
    mathInline: 0,
    mathDisplay: 0,
    errors: 0,
    messages: '',
  }
  for (const line of output.split('\n')) {
    const [data, info] = line.split(':')
    if (data.indexOf('Encoding') > -1) {
      results.encode = info.trim()
    }
    if (data.indexOf('in text') > -1) {
      results.textWords = parseInt(info, 10)
    }
    if (data.indexOf('in head') > -1) {
      results.headWords = parseInt(info, 10)
    }
    if (data.indexOf('outside') > -1) {
      results.outside = parseInt(info, 10)
    }
    if (data.indexOf('of head') > -1) {
      results.headers = parseInt(info, 10)
    }
    if (data.indexOf('Number of floats/tables/figures') > -1) {
      results.elements = parseInt(info, 10)
    }
    if (data.indexOf('Number of math inlines') > -1) {
      results.mathInline = parseInt(info, 10)
    }
    if (data.indexOf('Number of math displayed') > -1) {
      results.mathDisplay = parseInt(info, 10)
    }
    if (data === '(errors') {
      // errors reported as (errors:123)
      results.errors = parseInt(info, 10)
    }
    if (line.indexOf('!!! ') > -1) {
      // errors logged as !!! message !!!
      results.messages += line + '\n'
    }
  }
  return results
}

function _getAllowedImages() {
  return Settings.clsi?.docker?.allowedImages
}

function _isImageNameAllowed(imageName) {
  const allowedImages = _getAllowedImages()
  return !allowedImages || allowedImages.includes(imageName)
}

async function _emitMetrics(request, status, stats, timings) {
  if (request.metricsOpts.path === 'clsi-perf') {
    ClsiMetrics.e2eCompileDurationClsiPerfSeconds.set(
      { variant: request.metricsOpts.method },
      timings.compileE2E / 1000
    )
  }
  if (shouldSkipMetrics(request)) {
    return
  }

  // find the image tag to log it as a metric, e.g. 2015.1. This reports the
  // image the compile actually ran on, including any variant.
  let tag = 'default'
  const metricsImageName = request.runImageName ?? request.imageName
  if (metricsImageName != null) {
    const match = metricsImageName.match(/:(.*)/)
    if (match != null) {
      tag = match[1]
    }
  }

  const runs = stats.latexmk?.['latexmk-rule-times']
  let passes = 0
  if (runs != null) {
    let cumulativeRuleTimeMs = 0
    for (const run of runs) {
      if (LATEX_PASSES_RULES.has(run.rule)) {
        passes += 1
      }

      const rule = KNOWN_LATEXMK_RULES.has(run.rule) ? run.rule : 'other'
      ClsiMetrics.latexmkRuleDurationSeconds.observe(
        {
          group: request.compileGroup,
          rule,
        },
        run.time_ms / 1000
      )
      cumulativeRuleTimeMs += run.time_ms
    }

    const totalTimeMs = stats.latexmk?.['latexmk-time']?.total
    if (totalTimeMs != null) {
      ClsiMetrics.latexmkRuleDurationSeconds.observe(
        { group: request.compileGroup, rule: 'overhead' },
        (totalTimeMs - cumulativeRuleTimeMs) / 1000
      )
    }
  }

  const imgTimings = stats.latexmk?.['latexmk-img-times']
  if (imgTimings != null) {
    for (const timing of imgTimings) {
      ClsiMetrics.imageProcessingDurationSeconds.observe(
        {
          group: request.compileGroup,
          type: timing.type,
        },
        timing.time_ms / 1000
      )
    }
  }

  ClsiMetrics.compilesTotal.inc({
    status,
    engine: request.compiler,
    image: tag,
    compile: request.metricsOpts.compile,
    group: request.compileGroup,
    draft: request.draft ? 'true' : 'false',
    stop_on_first_error: request.stopOnFirstError ? 'true' : 'false',
    passes,
    type: request.syncType,
    png2pdf: request.png2pdf ? 'true' : 'false',
  })

  if (timings.sync != null) {
    ClsiMetrics.syncResourcesDurationSeconds.observe(
      {
        type: request.syncType,
        compile: request.metricsOpts.compile,
        group: request.compileGroup,
      },
      timings.sync / 1000
    )
  }

  if (timings.waitToRun != null) {
    ClsiMetrics.waitToRunDurationSeconds.observe(
      { compile: request.metricsOpts.compile, group: request.compileGroup },
      timings.waitToRun / 1000
    )
  }

  if (timings.compile != null) {
    ClsiMetrics.compileDurationSeconds.observe(
      {
        status,
        engine: request.compiler,
        compile: request.metricsOpts.compile,
        group: request.compileGroup,
        passes: passes === 0 ? 'none' : passes === 1 ? 'single' : 'multiple',
      },
      timings.compile / 1000
    )
  }

  if (timings.output != null) {
    ClsiMetrics.processOutputFilesDurationSeconds.observe(
      {
        compile: request.metricsOpts.compile,
        group: request.compileGroup,
      },
      timings.output / 1000
    )
  }

  if (timings.compileE2E != null) {
    ClsiMetrics.e2eCompileDurationSeconds.observe(
      {
        compileFromHistory: request.isCompileFromHistory,
        compile: request.metricsOpts.compile,
        group: request.compileGroup,
      },
      timings.compileE2E / 1000
    )
  }

  if (timings['max-rss'] != null) {
    const maxRssBytes = timings['max-rss'] * 1024 // convert kbytes to bytes
    ClsiMetrics.compileMaxRssBytes.observe(
      {
        engine: request.compiler,
        compile: request.metricsOpts.compile,
        group: request.compileGroup,
      },
      maxRssBytes
    )
    if (maxRssBytes > Settings.maxRssLogThresholdBytes) {
      logger.warn(
        {
          projectId: request.project_id,
          userId: request.user_id,
          maxRssBytes,
          engine: request.compiler,
          compile: request.metricsOpts.compile,
          group: request.compileGroup,
          imageName: request.imageName,
        },
        'compile exceeded max rss threshold'
      )
    }
  }

  await Modules.notify('compileMetrics', {
    request,
    stats,
    timings,
    status,
    compileName: getCompileName(request.project_id, request.user_id),
  })
}

// Fork delta (re-applied over upstream 6.4.1): compiles-dir expiry sweep.
// Upstream's diskCleanup setting covers cache outputs, but the fork's
// ProjectPersistenceManager calls CompileManager.clearExpiredProjects on the
// compiles dir; keep it exported so that call path keeps working.
async function _findAllDirs() {
  const root = Settings.path.compilesDir
  const files = await fsPromises.readdir(root)
  const allDirs = files.map(file => Path.join(root, file))
  return allDirs
}

async function clearExpiredProjects(maxCacheAgeMs) {
  const now = Date.now()
  const dirs = await _findAllDirs()
  for (const dir of dirs) {
    let stats
    try {
      stats = await fsPromises.stat(dir)
    } catch (_err) {
      // ignore errors checking directory
      continue
    }

    const age = now - stats.mtime
    const hasExpired = age > maxCacheAgeMs
    if (hasExpired) {
      await fsPromises.rm(dir, { force: true, recursive: true })
    }
  }
}

function _resolveImageName(imageName) {
  if (!imageName) return imageName
  const name = imageName.replace(/^\/+/, '') // strip leading slashes
  // If it already has a registry prefix (contains a dot before the first
  // slash, or no slash at all and the default image has one), resolve it.
  const defaultImage =
    (Settings.clsi && Settings.clsi.docker && Settings.clsi.docker.image) || ''
  const registry = defaultImage.split('/').slice(0, -1).join('/')
  // If the name has no slash (bare name like "texlive-full:2026.1") and
  // the default image has a registry, prefix it.
  if (!name.includes('/') && registry) {
    return `${registry}/${name}`
  }
  return name
}

export default {
  timeSinceLastSuccessfulCompile,
  doCompileWithLock: callbackify(doCompileWithLock),
  stopCompile: callbackify(stopCompile),
  waitForCompile: callbackify(waitForCompile),
  clearProject: callbackify(clearProject),
  clearExpiredProjects: callbackify(clearExpiredProjects),
  syncFromCode: callbackifyMultiResult(syncFromCode, [
    'codePositions',
    'downloadedFromCache',
  ]),
  syncFromPdf: callbackifyMultiResult(syncFromPdf, [
    'pdfPositions',
    'downloadedFromCache',
  ]),
  wordcount: callbackify(wordcount),
  promises: {
    doCompileWithLock,
    stopCompile,
    waitForCompile,
    clearProject,
    clearExpiredProjects,
    syncFromCode,
    syncFromPdf,
    wordcount,
  },
}
