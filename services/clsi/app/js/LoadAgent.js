// @ts-check
import os from 'node:os'
import Settings from '@overleaf/settings'
import Metrics from '@overleaf/metrics'
import * as DiskCleanup from './DiskCleanup.js'
import LockManager from './LockManager.js'

/**
 * @return {number} the weight to offer to HAProxy, in percent of the server
 *   weight in clsi-lb
 */
export function computeWeight() {
  const { max_weight: maxWeight } = Settings.internal.load_balancer_agent
  // staging clsis have 1 cpu core only
  const availableWorkingCpus = Math.max(os.cpus().length - 1, 1)

  // A running compile uses its share of a CPU at most, so the load beyond
  // the compiles lingers from those that are done. A compile that the load
  // does not show yet, or the share of a CPU it does not use, counts softly.
  const { compiling, pending } = LockManager.countCompiles()
  const compileLoad = Math.min(os.loadavg()[0], compiling)
  const cpuFactor =
    (availableWorkingCpus - compileLoad) /
    (availableWorkingCpus + compiling - compileLoad)
  // The compiles that write their files or wait to run fill the room before
  // all are turned away.
  const pendingFactor = Math.max(1 - pending / Settings.compileOverloadLimit, 0)
  // The tighter of the two sets the weight: two that each have room left do
  // not add up to maint.
  return (
    Math.min(cpuFactor, pendingFactor) * maxWeight * DiskCleanup.getLoadFactor()
  )
}

/**
 * @param {number} weight from computeWeight
 * @param {boolean} maint whether clsi turns new compiles away, or a disk is
 *   critically low
 * @return {string} the reply to the agent-check of HAProxy
 */
export function renderReply(weight, maint) {
  const { allow_maintenance: allowMaintenance } =
    Settings.internal.load_balancer_agent
  if (maint) {
    // Maint will move existing and new projects to different servers.
    if (allowMaintenance) return 'maint, 0%'
    // This metric records how often we would have gone into maintenance mode.
    Metrics.inc('clsi-prevented-maint')
    // clsi turns new compiles away: take few new projects
    weight = 1
  }
  // Ready will cancel the maint state. A VM that takes compiles keeps its
  // projects: a weight of 1% at least, as 0% would drain it.
  // HAProxy rejects a weight with decimals, so round it.
  return `up, ready, ${Math.max(Math.round(weight), 1)}%`
}

/**
 * @return {string} the reply to the agent-check of HAProxy
 */
export function getReply() {
  return renderReply(
    computeWeight(),
    LockManager.isOverloaded() || DiskCleanup.isAnyDiskCriticalLow()
  )
}
