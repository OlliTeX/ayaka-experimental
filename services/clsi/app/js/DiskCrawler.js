// @ts-check
import fs from 'node:fs'
import Path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import logger from '@overleaf/logger'
import Metrics from '@overleaf/metrics'
import Settings from '@overleaf/settings'
import * as CompileState from './CompileState.js'
import OutputCacheManager from './OutputCacheManager.js'

/**
 * @param {any} err
 * @param {string} code
 * @return {boolean}
 */
function hasCode(err, code) {
  return err instanceof Error && 'code' in err && err.code === code
}

/**
 * Slow down to iops IO operations per second, in batches: every 21st operation
 * sleeps for the time the batch took less than its share.
 *
 * @param {number} iops
 */
function slowDownIOFactory(iops) {
  const sleepPerIOOperation = 1000 / iops
  let start = performance.now()
  let nOperations = 0
  return async () => {
    if (nOperations++ < 20) return
    const end = performance.now()
    const backOff = nOperations * sleepPerIOOperation - (end - start)
    start = end
    if (backOff > 0) {
      await setTimeout(backOff)
      start += backOff
    }
    nOperations = 0
  }
}

/**
 * Remove a file or folder that is not an output dir or a build, if it is from
 * before the start of the process. clsi writes no such names. Leave newer ones
 * alone, in case something else is writing them.
 *
 * @param {string} path
 */
async function removeStray(path) {
  try {
    const { mtimeMs } = await fs.promises.stat(path)
    if (mtimeMs >= performance.timeOrigin) return
    await fs.promises.rm(path, { recursive: true, force: true })
    Metrics.inc('disk_cleanup', 1, { path: 'stray' })
  } catch (err) {
    if (hasCode(err, 'ENOENT')) return
    logger.warn({ err, path }, 'failed to remove stray entry')
    Metrics.inc('disk_cleanup', 1, { path: 'failed' })
  }
}

/**
 * Record the builds of an output dir and remove its strays, in turn with the
 * other operations on it.
 *
 * @param {string} name
 * @param {() => Promise<void>} slowDownIO
 */
async function crawlOutputBuilds(name, slowDownIO) {
  const outputDir = Path.join(Settings.path.outputDir, name)
  const buildsDir = Path.join(outputDir, OutputCacheManager.CACHE_SUBDIR)
  await slowDownIO()
  await OutputCacheManager.promises.queueDirOperation(outputDir, async () => {
    let hasBuilds = false
    const strays = []
    try {
      // The iterator closes the dir, also when the loop throws.
      for await (const { name: entry } of await fs.promises.opendir(
        buildsDir
      )) {
        if (OutputCacheManager.BUILD_REGEX.test(entry)) {
          CompileState.addBuild(name, entry)
          hasBuilds = true
        } else if (OutputCacheManager.RESTORED_BUILD_REGEX.test(entry)) {
          CompileState.addRestoredBuild(name, entry)
          hasBuilds = true
        } else {
          strays.push(Path.join(buildsDir, entry))
        }
      }
    } catch (err) {
      if (hasCode(err, 'ENOTDIR')) {
        await slowDownIO()
        await removeStray(outputDir)
        return
      }
      if (!hasCode(err, 'ENOENT')) throw err
    }
    for (const path of strays) {
      await slowDownIO()
      await removeStray(path)
    }
    if (!hasBuilds) {
      // Nothing for the disk cleanup to track: remove the output dir.
      await slowDownIO()
      await fs.promises.rm(outputDir, { recursive: true, force: true })
    }
  })
}

/**
 * Record the last use of a compile dir or cache dir by its mtime.
 *
 * @param {string} dir
 * @param {string} name
 * @param {() => Promise<void>} slowDownIO
 */
async function recordUseOnDisk(dir, name, slowDownIO) {
  await slowDownIO()
  let stats
  try {
    stats = await fs.promises.stat(Path.join(dir, name))
  } catch (err) {
    if (hasCode(err, 'ENOENT')) return // The dir is gone already.
    throw err
  }
  // A use of 0 means none.
  CompileState.recordUse(name, Math.max(1, stats.mtime.getTime()))
}

/**
 * Crawl the entries of a dir one at a time. Log a failure and move on.
 *
 * @param {string} dir
 * @param {() => Promise<void>} slowDownIO
 * @param {(name: string) => Promise<void>} fn
 * @return {Promise<number>} the number of entries
 */
async function crawlDir(dir, slowDownIO, fn) {
  let n = 0
  try {
    await slowDownIO()
    // The iterator closes the dir, also when the loop throws.
    for await (const { name } of await fs.promises.opendir(dir)) {
      n++
      try {
        await fn(name)
      } catch (err) {
        logger.warn({ err, dir, name }, 'failed to crawl entry')
        Metrics.inc('disk_cleanup', 1, { path: 'failed' })
      }
    }
  } catch (err) {
    logger.warn({ err, dir }, 'failed to crawl dir')
    Metrics.inc('disk_cleanup', 1, { path: 'failed' })
  }
  return n
}

/**
 * Record what is on disk for the disk cleanup: the compile dirs and cache dirs
 * by their mtime, and the output builds. Remove the strays from before the
 * start, and the output dirs without builds. Requests, compiles, saves,
 * expiries, synctex downloads and conversions record theirs as they go. Run in
 * the background after the start, before the cleanup rounds.
 */
export async function crawlDisk() {
  const t0 = performance.now()
  const slowDownIO = slowDownIOFactory(Settings.diskCleanup.startUpCrawlerIOPS)
  const { compilesDir, clsiCacheDir, outputDir } = Settings.path
  const nCompileDirs = await crawlDir(compilesDir, slowDownIO, name =>
    recordUseOnDisk(compilesDir, name, slowDownIO)
  )
  const nCacheDirs = await crawlDir(clsiCacheDir, slowDownIO, name =>
    recordUseOnDisk(clsiCacheDir, name, slowDownIO)
  )
  const nOutputDirs = await crawlDir(outputDir, slowDownIO, name =>
    crawlOutputBuilds(name, slowDownIO)
  )
  const durMs = Math.ceil(performance.now() - t0)
  Metrics.gauge('disk_cleanup_crawl_duration_seconds', durMs / 1000)
  logger.info(
    { nCompileDirs, nCacheDirs, nOutputDirs, durMs },
    'crawled the disk'
  )
}
