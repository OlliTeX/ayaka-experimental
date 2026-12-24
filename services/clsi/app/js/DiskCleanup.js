// @ts-check
import fs from 'node:fs'
import Path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import CompileManager from './CompileManager.js'
import * as CompileState from './CompileState.js'
import { crawlDisk } from './DiskCrawler.js'
import LockManager from './LockManager.js'
import OutputCacheManager from './OutputCacheManager.js'
import RequestParser from './RequestParser.js'
import UrlCache from './UrlCache.js'

// Below the target, never expire anything younger, even when the disk stays
// low for other reasons. A retried compile keeps its build id, which dates
// from before its first attempt: its output has to stay for twice the longest
// compile.
const MIN_AGE_MS = 2 * RequestParser.MAX_COMPILE_DURATION_MS
// The output of a submission or a conversion is downloaded right after it is
// made.
const ONE_OFF_MAX_AGE_MS = 5 * 60 * 1000
// Bounds of the window over the oldest item, see runRound.
const MIN_WINDOW_MS = 60 * 1000
const MAX_WINDOW_MS = 60 * 60 * 1000

// Collect disk stats frequently for /metrics, the load agent and the health
// check.
const DISK_STATS_INTERVAL_MS = 10_000
// Pause after a failed run of the disk stats or of a cleanup round.
const RETRY_DELAY_MS = 3_000

// The free space of the fullest disk at the last read, in percent.
let lowestFreePercentNow = 100
// The window over the oldest item for the next round, see runRound.
let windowMs = MIN_WINDOW_MS
// Compiles and output dirs the last round failed to clean up. They do not
// count as the oldest item, so that one of them cannot hold up the cleanup of
// the others.
let failed = new Set()

// The lowest free space of each path since the start, in percent.
/** @type {Map<string, number>} */
const lowestFreePercentEver = new Map()
// The same since the last scrape of /metrics, to show dips between scrapes.
/** @type {Map<string, number>} */
const lowestFreePercentSinceScrape = new Map()
// Per level, when the fullest disk went below it, and the longest stretch
// below it since the start, in ms.
const belowLevels = {
  target: { since: 0, maxMs: 0 },
  critical: { since: 0, maxMs: 0 },
}

export function getWindowMs() {
  return windowMs
}

export function getLoadFactor() {
  const { targetFreePercent, criticalFreePercent } = Settings.diskCleanup
  if (lowestFreePercentNow < criticalFreePercent) return 0
  if (lowestFreePercentNow >= targetFreePercent) return 1
  return (
    (lowestFreePercentNow - criticalFreePercent) /
    (targetFreePercent - criticalFreePercent)
  )
}

export function isAnyDiskCriticalLow() {
  return lowestFreePercentNow < Settings.diskCleanup.criticalFreePercent
}

/**
 * @return {Generator<[string, number]>} the lowest free space of each path
 *   since the last call, in percent
 */
export function* takeLowestFreePercentSinceScrape() {
  for (const [path, percent] of lowestFreePercentSinceScrape) {
    lowestFreePercentSinceScrape.delete(path)
    yield [path, percent]
  }
}

/**
 * @param {{since: number}} stretch
 * @param {number} now
 */
function msBelow({ since }, now) {
  return since === 0 ? 0 : now - since
}

/**
 * @return {Generator<[string, number]>} per level, how long the fullest disk
 *   has been below it, in seconds
 */
export function* getSecondsBelow() {
  const now = Date.now()
  for (const [level, stretch] of Object.entries(belowLevels)) {
    yield [level, msBelow(stretch, now) / 1000]
  }
}

/**
 * @return {Generator<[string, number]>} per level, the longest stretch of the
 *   fullest disk below it since the start, in seconds
 */
export function* getMaxSecondsBelow() {
  const now = Date.now()
  for (const [level, stretch] of Object.entries(belowLevels)) {
    yield [level, Math.max(stretch.maxMs, msBelow(stretch, now)) / 1000]
  }
}

/**
 * @param {Map<string, number>} lowest free space by path, in percent
 * @param {string} path
 * @param {number} percent
 * @return {number} the lowest free space of the path
 */
function trackLowest(lowest, path, percent) {
  const value = Math.min(lowest.get(path) ?? 100, percent)
  lowest.set(path, value)
  return value
}

/**
 * @param {{since: number, maxMs: number}} stretch
 * @param {boolean} isBelow
 * @param {number} now
 */
function trackBelow(stretch, isBelow, now) {
  stretch.maxMs = Math.max(stretch.maxMs, msBelow(stretch, now))
  if (!isBelow) stretch.since = 0
  else if (stretch.since === 0) stretch.since = now
}

/**
 * @return {Promise<{freePercent: number, freeBytes: number}>} the free space
 *   of the fullest disk, in percent and in bytes
 */
export async function collectDiskStats() {
  const paths = [
    Settings.path.compilesDir,
    Settings.path.outputDir,
    Settings.path.clsiCacheDir,
  ]

  let freePercent = 100
  let freeBytes = 0
  for (const path of paths) {
    try {
      const { blocks, bavail, bsize } = await fs.promises.statfs(path)
      // bavail: free space available to unprivileged users.
      const diskAvailablePercent = (bavail / blocks) * 100
      Metrics.gauge('disk_available_percent', diskAvailablePercent, 1, {
        path,
      })
      const lowestEver = trackLowest(
        lowestFreePercentEver,
        path,
        diskAvailablePercent
      )
      Metrics.gauge('disk_available_lowest_percent', lowestEver, 1, { path })
      trackLowest(lowestFreePercentSinceScrape, path, diskAvailablePercent)
      if (diskAvailablePercent <= freePercent) {
        freePercent = diskAvailablePercent
        freeBytes = bavail * bsize
      }
    } catch (err) {
      logger.err({ err, path }, 'error getting disk usage')
    }
  }
  lowestFreePercentNow = freePercent
  const now = Date.now()
  const { targetFreePercent, criticalFreePercent } = Settings.diskCleanup
  trackBelow(belowLevels.target, freePercent < targetFreePercent, now)
  trackBelow(belowLevels.critical, freePercent < criticalFreePercent, now)
  return { freePercent, freeBytes }
}

export function initMetrics() {
  Metrics.gauge(
    'disk_cleanup_target_free_percent',
    Settings.diskCleanup.targetFreePercent
  )
  new Metrics.prom.Gauge({
    name: 'disk_available_lowest_since_scrape_percent',
    help: 'Lowest free disk space of each path since the last scrape',
    labelNames: ['path'],
    collect() {
      for (const [path, percent] of takeLowestFreePercentSinceScrape()) {
        this.set({ path }, percent)
      }
    },
  })
  new Metrics.prom.Gauge({
    name: 'disk_below_level_seconds',
    help: 'How long the fullest disk has been below a level',
    labelNames: ['level'],
    collect() {
      for (const [level, seconds] of getSecondsBelow()) {
        this.set({ level }, seconds)
      }
    },
  })
  new Metrics.prom.Gauge({
    name: 'disk_below_level_max_seconds',
    help: 'Longest stretch of the fullest disk below a level since the start',
    labelNames: ['level'],
    collect() {
      for (const [level, seconds] of getMaxSecondsBelow()) {
        this.set({ level }, seconds)
      }
    },
  })
}

/**
 * Collect the disk stats periodically. Crawl the disk in the background, then
 * run the cleanup rounds.
 */
export function init() {
  initMetrics()
  runForever('collecting disk stats', async () => {
    await collectDiskStats()
    return DISK_STATS_INTERVAL_MS
  })

  crawlThenCleanUp()
}

/**
 * The cleanup needs every compile of a project, to tell when the last one takes
 * the project cache. In SaaS production, clsi starts on an empty disk, and the
 * crawl finishes right away.
 */
async function crawlThenCleanUp() {
  try {
    await crawlDisk()
  } catch (err) {
    logger.err({ err }, 'failed to crawl the disk')
  }
  await runForever('disk cleanup round', runRound)
}

/**
 * Run fn, and again after the pause it returns, one run at a time. Log a
 * failure, and retry after a short pause.
 *
 * @param {string} name
 * @param {() => Promise<number>} fn returns the pause before its next run
 */
async function runForever(name, fn) {
  while (true) {
    let pauseMs
    try {
      pauseMs = await fn()
    } catch (err) {
      logger.err({ err }, `${name} failed`)
      pauseMs = RETRY_DELAY_MS
    }
    await setTimeout(pauseMs)
  }
}

/**
 * Remove what a compile left on disk: its compile dir and its per-user cache
 * dir. The last compile of a project takes the project cache with it, and a
 * cache clear always does, after waiting for a pending cleanup. Skip the
 * compile when it is running, and keep a use that arrives meanwhile. Its output
 * builds expire on their own.
 *
 * @param {string} name
 * @param {'expired' | 'cleared'} [reason]
 * @return {Promise<boolean>} whether it removed the compile
 */
export async function removeCompile(name, reason = 'expired') {
  const compileDir = Path.join(Settings.path.compilesDir, name)
  const lock =
    reason === 'cleared'
      ? await LockManager.acquireForCleanupWhenFree(compileDir)
      : LockManager.acquireForCleanup(compileDir)
  if (!lock) {
    Metrics.inc('disk_cleanup', 1, { path: 'locked' })
    return false
  }
  const lastUse = CompileState.getLastUse(name)
  try {
    if (CompileState.isPerUserCompile(name)) {
      await fs.promises.rm(Path.join(Settings.path.clsiCacheDir, name), {
        recursive: true,
        force: true,
      })
    }
    if (reason === 'cleared' || CompileState.isLastCompileOfProject(name)) {
      await UrlCache.promises.clearProject(CompileState.getProjectKey(name), {
        reason,
      })
    }
    await CompileManager.promises.clearProject(name, lastUse)
  } finally {
    lock.release()
  }
  return true
}

/**
 * One round of the disk cleanup: expire compiles and output builds past their
 * maximum age, the output of a submission or a conversion after five minutes,
 * and the output builds beyond the newest few of each compile.
 * While the disk is below the target, also expire the compiles and the output
 * builds older than the oldest of their kind plus a window, up to a minimum
 * age. The window doubles after a round that found the disk below the target,
 * at least to the time between two rounds, and halves otherwise. Expire the
 * restored builds but the last, and all of them below the target.
 *
 * @return {Promise<number>} the pause before the next round, 1ms while the
 *   disk is below the target and the round expired anything
 */
export async function runRound() {
  const { freePercent, freeBytes } = await collectDiskStats()
  const now = Date.now()
  let oldestUse = Infinity
  // Sorts after the build ids until 2527, which start with 11 hex chars of the
  // date.
  let oldestBuild = 'fffffffffff'
  let nCompiles = 0
  let nOutputs = 0
  let nBuilds = 0
  let nRestoredBuilds = 0

  // Synchronous: it blocks the event loop for the whole state (50k on a modern CPU ~ 5ms).
  const readStart = performance.now()
  for (const [
    name,
    { lastUse, builds, restoredBuilds },
  ] of CompileState.entries()) {
    if (lastUse > 0) nCompiles++
    if (builds.length > 0 || restoredBuilds.length > 0) nOutputs++
    nBuilds += builds.length
    nRestoredBuilds += restoredBuilds.length
    if (failed.has(name)) continue
    if (lastUse > 0 && lastUse < oldestUse) oldestUse = lastUse
    if (builds.length > 0 && builds[0] < oldestBuild) oldestBuild = builds[0]
  }
  Metrics.gauge(
    'disk_cleanup_state_read_duration_seconds',
    (performance.now() - readStart) / 1000
  )
  Metrics.gauge('disk_cleanup_state_count', nCompiles, 1, { kind: 'compiles' })
  Metrics.gauge('disk_cleanup_state_count', nOutputs, 1, { kind: 'outputs' })
  Metrics.gauge('disk_cleanup_state_count', nBuilds, 1, { kind: 'builds' })
  Metrics.gauge('disk_cleanup_state_count', nRestoredBuilds, 1, {
    kind: 'restored-builds',
  })

  // Compare the build ids as strings, and read the time of the oldest only.
  const oldestBuildTime = CompileState.getBuildTime(oldestBuild)
  const isLow = freePercent < Settings.diskCleanup.targetFreePercent
  let compileCutoff = now - Settings.diskCleanup.compileMaxAgeMs
  let outputCutoff = now - Settings.diskCleanup.outputMaxAgeMs
  if (isLow) {
    const minAgeCutoff = now - MIN_AGE_MS
    compileCutoff = Math.max(
      compileCutoff,
      Math.min(oldestUse + windowMs, minAgeCutoff)
    )
    outputCutoff = Math.max(
      outputCutoff,
      Math.min(oldestBuildTime + windowMs, minAgeCutoff)
    )
  }
  const outputCutoffKey = CompileState.getBuildTimeKey(outputCutoff)
  const oneOffCutoffKey = CompileState.getBuildTimeKey(now - ONE_OFF_MAX_AGE_MS)

  const failedThisRound = new Set()
  const fail = (err, name) => {
    logger.warn({ err, name }, 'disk cleanup failed')
    Metrics.inc('disk_cleanup', 1, { path: 'failed' })
    failedThisRound.add(name)
  }
  let expiredAny = false
  // Walk the live state: skip the entries removed meanwhile, and check new ones
  // against the same cutoffs.
  for (const [name, entry] of CompileState.entries()) {
    if (entry.lastUse > 0 && entry.lastUse < compileCutoff) {
      try {
        if (await removeCompile(name)) {
          Metrics.inc('disk_cleanup', 1, { path: 'compile' })
          expiredAny = true
        }
      } catch (err) {
        fail(err, name)
      }
    }
    const expired = entry.getExpiredBuilds(
      outputCutoffKey,
      oneOffCutoffKey,
      false,
      isLow
    )
    if (expired.length > 0) {
      try {
        await OutputCacheManager.promises.expireOutputFiles(
          Path.join(Settings.path.outputDir, name),
          expired
        )
        Metrics.inc('disk_cleanup', 1, { path: 'output' })
        expiredAny = true
      } catch (err) {
        fail(err, name)
      }
    }
  }
  failed = failedThisRound
  const after = await collectDiskStats()

  const pauseMs = isLow && expiredAny ? 1 : Settings.diskCleanup.intervalMs
  const durationMs = Date.now() - now
  // Move the cutoff at least as fast as the clock, from one round to the next.
  const roundPeriodMs = durationMs + pauseMs
  windowMs = isLow
    ? Math.min(MAX_WINDOW_MS, Math.max(windowMs * 2, roundPeriodMs))
    : Math.max(MIN_WINDOW_MS, windowMs / 2)

  Metrics.gauge('disk_cleanup_round_duration_seconds', durationMs / 1000)
  Metrics.gauge('disk_cleanup_round_freed_bytes', after.freeBytes - freeBytes)
  Metrics.gauge('disk_cleanup_window_seconds', windowMs / 1000)
  Metrics.gauge(
    'disk_cleanup_max_age_seconds',
    (now - compileCutoff) / 1000,
    1,
    { kind: 'compiles' }
  )
  Metrics.gauge(
    'disk_cleanup_max_age_seconds',
    (now - outputCutoff) / 1000,
    1,
    { kind: 'builds' }
  )
  Metrics.gauge(
    'disk_cleanup_oldest_age_seconds',
    Math.max(0, now - oldestUse) / 1000,
    1,
    { kind: 'compiles' }
  )
  Metrics.gauge(
    'disk_cleanup_oldest_age_seconds',
    Math.max(0, now - oldestBuildTime) / 1000,
    1,
    { kind: 'builds' }
  )
  // Keep the name and unit for the dashboards to compare behavior over a long horizon.
  Metrics.gauge('project_persistence_expiry_timeout', now - compileCutoff)
  return pauseMs
}
