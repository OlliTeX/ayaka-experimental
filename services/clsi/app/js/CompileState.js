// @ts-check
import Metrics from '@overleaf/metrics'
import OError from '@overleaf/o-error'
import Settings from '@overleaf/settings'

/**
 * What the disk cleanup knows about each compile, by compile name:
 * `<projectId>`, `<projectId>-<userId>`, or the name of a submission or
 * conversion.
 *
 * A compile counts as used when a compile, wordcount or conversion request for
 * it arrives, when a synctex download goes into its compile dir, and when a
 * compile of it finishes. A conversion counts as used while it runs. At
 * startup, the mtime of its compile dir or cache dir stands in for the last
 * use. The use is forgotten when the disk cleanup or a cache clear removes the
 * compile, or when a conversion has removed its dirs.
 *
 * Its output builds are recorded when a compile saves one, a synctex file is
 * downloaded into one from clsi-cache, or a conversion writes one, and
 * forgotten when an expiry removes them. At startup, a crawl records the
 * builds on disk.
 *
 * The disk cleanup removes what is past its age, the output of a submission or
 * a conversion after five minutes, and the output builds beyond the newest few
 * of a compile. A compile keeps one restored build, of any age, until a save
 * or a low disk.
 * The container cleanup keeps the container of a compile used recently.
 */

/**
 * @typedef {'project' | 'user' | 'submission' | 'conversion'} Kind a compile
 *   of the project, of a user, or of a submission, or a conversion
 */

// Keep the newest output builds of a compile, fewer of a per-user compile, and
// one of a submission. A conversion writes one.
const MAX_BUILDS = { project: 3, user: 2, submission: 1, conversion: 1 }

class CompileStateEntry {
  /**
   * @param {Kind} kind
   */
  constructor(kind) {
    /** when the compile was last used, 0 if unknown */
    this.lastUse = 0
    /** @type {string[]} the ids of the output builds, oldest first */
    this.builds = []
    this.kind = kind
    // Stored: a lookup by the kind slows down the walk of the cleanup round.
    this.maxBuilds = MAX_BUILDS[kind]
    /** @type {string[]} <editorId>-<buildId> */
    this.restoredBuilds = []
  }

  /**
   * @return {boolean} whether the entry holds neither a use nor builds
   */
  isEmpty() {
    return (
      this.lastUse === 0 &&
      this.builds.length === 0 &&
      this.restoredBuilds.length === 0
    )
  }

  /**
   * @param {string} buildId
   */
  addRestoredBuild(buildId) {
    if (this.restoredBuilds.includes(buildId)) return
    this.restoredBuilds.push(buildId)
    Metrics.inc('disk_cleanup_state_changes', 1, {
      path: 'restored-build',
      method: 'added',
      kind: this.kind,
    })
  }

  /**
   * @param {string} buildId
   */
  removeRestoredBuild(buildId) {
    const i = this.restoredBuilds.indexOf(buildId)
    if (i === -1) return
    this.restoredBuilds.splice(i, 1)
    Metrics.inc('disk_cleanup_state_changes', 1, {
      path: 'restored-build',
      method: 'removed',
      kind: this.kind,
    })
  }

  /**
   * Find the saved builds made before the cutoff or beyond the newest few, and
   * the restored builds but the last. The last saved build takes all restored
   * builds with it.
   *
   * @param {string} cutoffKey see getBuildTimeKey
   * @param {string} oneOffCutoffKey the cutoff of a submission or a
   *   conversion
   * @param {boolean} [makeRoom] keep room for one more build among the newest,
   *   and no restored build
   * @param {boolean} [isLow] keep no restored build
   * @return {string[]} the expired builds
   */
  getExpiredBuilds(
    cutoffKey,
    oneOffCutoffKey,
    makeRoom = false,
    isLow = false
  ) {
    const key =
      this.kind === 'submission' || this.kind === 'conversion'
        ? oneOffCutoffKey
        : cutoffKey
    const maxBuilds = this.maxBuilds - (makeRoom ? 1 : 0)
    const nBeyondNewest = this.builds.length - maxBuilds
    const expired = this.builds.filter(
      (buildId, i) => i < nBeyondNewest || buildId < key
    )
    const lastSavedExpires =
      this.builds.length > 0 && expired.length === this.builds.length
    if (makeRoom || isLow || lastSavedExpires) {
      expired.push(...this.restoredBuilds)
    } else if (this.restoredBuilds.length > 1) {
      expired.push(...this.restoredBuilds.slice(0, -1))
    }
    return expired
  }

  /**
   * @param {string} buildId
   */
  addBuild(buildId) {
    if (this.builds.includes(buildId)) return
    this.builds.push(buildId)
    // A crawl can be late with an older build.
    this.builds.sort()
    Metrics.inc('disk_cleanup_state_changes', 1, {
      path: 'build',
      method: 'added',
      kind: this.kind,
    })
  }

  /**
   * @param {string} buildId
   */
  removeBuild(buildId) {
    const i = this.builds.indexOf(buildId)
    if (i === -1) return this.removeRestoredBuild(buildId)
    this.builds.splice(i, 1)
    Metrics.inc('disk_cleanup_state_changes', 1, {
      path: 'build',
      method: 'removed',
      kind: this.kind,
    })
  }
}

/** @type {Map<string, CompileStateEntry>} */
const STATE = new Map()
// project cache key -> number of compiles with a use, see getProjectKey
/** @type {Map<string, number>} */
const COMPILES_BY_PROJECT = new Map()

const COMPILES_PER_PROJECT_BUCKETS = [0, 1, 2, 3, 4, 5, 10, 20]

const PER_USER_COMPILE_NAME_REGEX = /^[a-f0-9]{24}-[a-f0-9]{24}$/
const PROJECT_ID_REGEX = /^[a-f0-9]{24}$/
const CONVERSION_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * @param {string} name
 */
export function isPerUserCompile(name) {
  return name.length === 49 && PER_USER_COMPILE_NAME_REGEX.test(name)
}

/**
 * @param {string} projectId
 * @param {string} [userId]
 * @return {string} the name of the compile of the user, else of the project
 */
export function getCompileName(projectId, userId) {
  return userId != null ? `${projectId}-${userId}` : projectId
}

/**
 * The key of the project cache: the project of a per-user compile, else the
 * whole name, as submissions and conversions use their own id.
 *
 * @param {string} name
 */
export function getProjectKey(name) {
  return isPerUserCompile(name) ? name.slice(0, 24) : name
}

/**
 * @param {string} name
 * @param {Kind} kind
 * @param {number} delta
 */
function countCompile(name, kind, delta) {
  Metrics.inc('disk_cleanup_state_changes', 1, {
    path: 'compile',
    method: delta > 0 ? 'added' : 'removed',
    kind,
  })
  const key = getProjectKey(name)
  const n = (COMPILES_BY_PROJECT.get(key) ?? 0) + delta
  Metrics.histogram(
    'disk_cleanup_compiles_per_project',
    n,
    COMPILES_PER_PROJECT_BUCKETS
  )
  if (n > 0) {
    COMPILES_BY_PROJECT.set(key, n)
  } else {
    COMPILES_BY_PROJECT.delete(key)
  }
}

/**
 * @param {string} name of a compile with a use
 * @return {boolean} whether no other compile with a use shares its project
 *   cache
 */
export function isLastCompileOfProject(name) {
  return COMPILES_BY_PROJECT.get(getProjectKey(name)) === 1
}

/**
 * @param {string} name
 * @return {Kind} the kind of a compile by its name
 */
function getKind(name) {
  if (isPerUserCompile(name)) {
    return 'user'
  } else if (name.length === 24 && PROJECT_ID_REGEX.test(name)) {
    return 'project'
  } else if (name.length === 36 && CONVERSION_ID_REGEX.test(name)) {
    return 'conversion'
  } else {
    return 'submission'
  }
}

/**
 * @param {string} name
 * @return {CompileStateEntry}
 */
function getOrCreate(name) {
  let entry = STATE.get(name)
  if (!entry) {
    entry = new CompileStateEntry(getKind(name))
    STATE.set(name, entry)
  }
  return entry
}

/**
 * @param {string} name
 * @param {number} [ts]
 */
export function recordUse(name, ts = Date.now()) {
  // A use of 0 means none, and would be counted again on the next use.
  if (!(ts > 0)) throw new OError('invalid time of use', { name, ts })
  const entry = getOrCreate(name)
  if (entry.lastUse === 0) countCompile(name, entry.kind, 1)
  entry.lastUse = Math.max(entry.lastUse, ts)
}

/**
 * @param {string} name
 * @return {number} 0 when not known
 */
export function getLastUse(name) {
  return STATE.get(name)?.lastUse ?? 0
}

/**
 * @param {string} name
 * @param {CompileStateEntry} entry
 */
function dropIfEmpty(name, entry) {
  if (entry.isEmpty()) STATE.delete(name)
}

/**
 * Forget the use, unless a newer one arrived meanwhile.
 *
 * @param {string} name
 * @param {number} lastUse as seen before removing the compile
 */
export function clearUse(name, lastUse) {
  const entry = STATE.get(name)
  if (!entry || entry.lastUse === 0 || entry.lastUse > lastUse) return
  countCompile(name, entry.kind, -1)
  entry.lastUse = 0
  dropIfEmpty(name, entry)
}

// Build ids start with the hex date of the build, 11 chars until 2527: their
// string order is their age order.
const BUILD_TIME_LENGTH = 11

/**
 * @param {string} buildId
 * @return {number} when the build was made
 */
export function getBuildTime(buildId) {
  return parseInt(buildId.slice(0, BUILD_TIME_LENGTH), 16)
}

/**
 * @param {number} ts
 * @return {string} the ids of the builds made before ts sort before it
 */
export function getBuildTimeKey(ts) {
  return Math.floor(ts).toString(16).padStart(BUILD_TIME_LENGTH, '0')
}

/**
 * Record the build of a save, and find the builds that expire with it: the
 * ones made before the cutoff, the ones beyond the newest few, counting the new
 * build as one of them, even when it is older, and the restored builds (which
 * are superseded by the new compile output). A build recorded already expires
 * none.
 *
 * @param {string} name
 * @param {string} buildId
 * @param {string} [cutoffKey] see getBuildTimeKey, the maximum age by default
 * @return {string[]} the expired builds
 */
export function addSavedBuild(
  name,
  buildId,
  cutoffKey = getBuildTimeKey(Date.now() - Settings.diskCleanup.outputMaxAgeMs)
) {
  const entry = getOrCreate(name)
  if (entry.builds.includes(buildId)) return []
  // A submission keeps one build: the save expires its older ones anyway.
  const expired = entry.getExpiredBuilds(cutoffKey, cutoffKey, true)
  entry.addBuild(buildId)
  return expired
}

/**
 * Record a restored build, and find the earlier ones: a compile keeps one. A
 * build recorded already expires none.
 *
 * @param {string} name
 * @param {string} buildId <editorId>-<buildId>
 * @return {string[]} the expired restored builds
 */
export function addRestoredBuild(name, buildId) {
  const entry = getOrCreate(name)
  if (entry.restoredBuilds.includes(buildId)) return []
  const expired = entry.restoredBuilds.slice()
  entry.addRestoredBuild(buildId)
  return expired
}

/**
 * @param {string} name
 * @param {string} buildId
 */
export function addBuild(name, buildId) {
  getOrCreate(name).addBuild(buildId)
}

/**
 * @param {string} name
 * @param {string[]} buildIds
 * @return {boolean} whether any output build besides these is recorded
 */
export function hasOtherBuilds(name, buildIds) {
  const entry = STATE.get(name)
  if (!entry) return false
  const isOther = buildId => !buildIds.includes(buildId)
  return entry.builds.some(isOther) || entry.restoredBuilds.some(isOther)
}

/**
 * @param {string} name
 * @param {string[]} buildIds
 */
export function removeBuilds(name, buildIds) {
  const entry = STATE.get(name)
  if (!entry) return
  for (const buildId of buildIds) entry.removeBuild(buildId)
  dropIfEmpty(name, entry)
}

/**
 * @return {IterableIterator<[string, CompileStateEntry]>}
 */
export function entries() {
  return STATE.entries()
}
