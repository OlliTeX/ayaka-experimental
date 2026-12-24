import { EventEmitter, once } from 'node:events'
import logger from '@overleaf/logger'
import Errors from './Errors.js'
import RequestParser from './RequestParser.js'
import Metrics from '@overleaf/metrics'
import Settings from '@overleaf/settings'

// The lock timeout should cover the maximum end-to-end compile time.
const LOCK_TIMEOUT_MS = RequestParser.MAX_COMPILE_DURATION_MS

// Compile locks, in the order of their run: a lock is set again once its
// files are on disk, see Lock.queueToRun.
const LOCKS = new Map()
// Locks of the disk cleanup, see acquireForCleanup.
const CLEANUP_LOCKS = new Map()

/**
 * @param key
 * @return {Lock | undefined}
 */
function getExistingLock(key) {
  return LOCKS.get(key)
}

/**
 * A stopped lock counts as neither running nor pending, even while it still
 * syncs: it does not run.
 *
 * @return {{running: number, pending: number, compiling: number}} the
 *   compiles that hold a run slot, those that sync or wait for one, and the
 *   share of the CPUs that the running ones may use, by their load factors
 */
function countCompiles() {
  let running = 0
  let pending = 0
  let compiling = 0
  for (const lock of LOCKS.values()) {
    if (lock.runState === 'running') {
      running++
      compiling += lock.loadFactor
    } else if (lock.runState !== 'stopped') {
      pending++
    }
  }
  return { running, pending, compiling }
}

/**
 * Every compile syncs right away, then waits for a run slot, see
 * Lock.queueToRun. Past compileOverloadLimit compiles, all are turned away,
 * but the smoke test.
 *
 * @param key
 * @param {Object} [options]
 * @param {boolean} [options.isSmokeTest] runs past the limits, see
 *   SmokeTestProject
 * @param {number} [options.loadFactor] the share of a CPU that the compile
 *   may use
 * @return {Promise<Lock>}
 */
async function acquire(key, { isSmokeTest, loadFactor = 1 } = {}) {
  // A cleanup is short, wait for it rather than failing the compile.
  let cleanupLock
  while ((cleanupLock = CLEANUP_LOCKS.get(key))) {
    await once(cleanupLock, 'stateChanged')
  }
  const currentLock = LOCKS.get(key)
  if (currentLock != null) {
    if (currentLock.isExpired()) {
      logger.warn({ key }, 'Compile lock expired')
      currentLock.release()
    } else {
      throw new Errors.AlreadyCompilingError('compile in progress')
    }
  }

  Metrics.gauge('concurrent_compile_requests', LOCKS.size)
  if (!isSmokeTest && isOverloaded()) {
    Metrics.inc('exceeded-compilier-concurrency-limit')
    throw new Errors.TooManyCompileRequestsError(
      'too many concurrent compile requests'
    )
  }

  const lock = new Lock(key, LOCKS, { isSmokeTest, loadFactor })
  LOCKS.set(key, lock)
  return lock
}

/**
 * @return {boolean} whether clsi turns new compiles away, but the smoke test
 */
function isOverloaded() {
  return LOCKS.size >= Settings.compileOverloadLimit
}

/**
 * Lock the key for a short cleanup, unless it is locked already. An expired
 * compile lock counts as free, as in acquire. Compiles wait for the cleanup,
 * and it does not count towards the concurrency limit.
 *
 * @param key
 * @return {Lock | null}
 */
function acquireForCleanup(key) {
  if (CLEANUP_LOCKS.has(key)) return null
  const currentLock = LOCKS.get(key)
  if (currentLock != null) {
    if (!currentLock.isExpired()) return null
    logger.warn({ key }, 'Compile lock expired')
    currentLock.release()
  }
  const lock = new Lock(key, CLEANUP_LOCKS)
  CLEANUP_LOCKS.set(key, lock)
  return lock
}

/**
 * Like acquireForCleanup, after waiting for a pending cleanup. It takes the
 * lock right after the wait, before another waiter can.
 *
 * @param key
 * @return {Promise<Lock | null>}
 */
async function acquireForCleanupWhenFree(key) {
  let cleanupLock
  while ((cleanupLock = CLEANUP_LOCKS.get(key))) {
    await once(cleanupLock, 'stateChanged')
  }
  return acquireForCleanup(key)
}

function startNextRuns() {
  let { running } = countCompiles()
  for (const lock of LOCKS.values()) {
    if (running >= Settings.compileConcurrencyLimit) break
    if (lock.runState !== 'waiting') continue
    lock.startRun()
    running++
  }
  reportWaiting()
}

function reportWaiting() {
  let waiting = 0
  for (const lock of LOCKS.values()) {
    if (lock.runState === 'waiting') waiting++
  }
  Metrics.gauge('compile_requests_waiting_to_run', waiting)
}

/**
 * Waiters listen for its 'stateChanged' event, as with events.once and a
 * signal, once its run state changes, see stateVersion.
 */
class Lock extends EventEmitter {
  constructor(key, locks, { isSmokeTest, loadFactor } = {}) {
    super()
    // not a leak: each wait for the build listens
    this.setMaxListeners(0)
    this.key = key
    this.locks = locks
    this.isSmokeTest = isSmokeTest
    this.loadFactor = loadFactor
    this.expiresAt = Date.now() + LOCK_TIMEOUT_MS
    /**
     * As to its run slot: syncing first, then waiting for one, running, or
     * stopped before it ran; released at last.
     *
     * @type {'syncing' | 'waiting' | 'running' | 'stopped' | 'released'}
     */
    this.runState = 'syncing'
    // waiters of the build hear of each change of its run state
    this.stateVersion = 0
  }

  isExpired() {
    return Date.now() >= this.expiresAt
  }

  /**
   * Wait for a run slot, once the files are on disk. The smoke test runs
   * right away.
   *
   * @return {Promise<boolean>} whether it runs: false once stopped or
   *   released before
   */
  async queueToRun() {
    if (this.runState === 'syncing') {
      this.setRunState('waiting')
      // the queue moves without it: only a sync or a run can hang
      this.expiresAt = Infinity
      // to the end of the run order
      this.locks.delete(this.key)
      this.locks.set(this.key, this)
      if (this.isSmokeTest) {
        this.startRun()
      } else {
        startNextRuns()
      }
      if (this.runState === 'waiting') {
        Metrics.inc('compile-waits-to-run')
      }
      while (this.runState === 'waiting') {
        await once(this, 'stateChanged')
      }
    }
    return this.runState === 'running'
  }

  /**
   * Stop a lock that syncs or waits to run: it does not run. Its compile still
   * releases it.
   */
  stopWaiting() {
    if (this.runState !== 'syncing' && this.runState !== 'waiting') return
    this.setRunState('stopped')
  }

  startRun() {
    // the time to compile counts from the run
    this.expiresAt = Date.now() + LOCK_TIMEOUT_MS
    this.setRunState('running')
  }

  setRunState(runState) {
    this.runState = runState
    this.stateVersion++
    this.emit('stateChanged')
  }

  release() {
    // an expired lock may have been taken over by another compile since
    const lockWasActive =
      this.locks.get(this.key) === this && this.locks.delete(this.key)
    if (this.isExpired()) {
      Metrics.inc('compile_lock_expired_before_release')
    }
    if (!lockWasActive) {
      logger.error({ key: this.key }, 'Lock was released twice')
      return
    }
    // a lock released before it ran does not run, one that ran frees its
    // slot
    this.setRunState('released')
    if (this.locks === LOCKS) {
      Metrics.gauge('concurrent_compile_requests', LOCKS.size)
      startNextRuns()
    }
  }
}

/**
 * Fork delta (re-applied over upstream 6.4.1): the sandboxed DockerRunner
 * (fork-only file) still speaks the 6.3.4 LockManager API
 * runWithLock(key, runner, callback). Bridge it onto acquire()/lock.release().
 */
function runWithLock(key, runner, callback) {
  if (callback == null) callback = () => {}
  acquire(key).then(
    lock =>
      runner(error => {
        lock.release()
        callback(error)
      }),
    error => callback(error)
  )
}

export default {
  acquire,
  acquireForCleanup,
  acquireForCleanupWhenFree,
  countCompiles,
  getExistingLock,
  isOverloaded,
  runWithLock,
}
