// @ts-check

import { historyIsSourceOfTruth } from '@overleaf/editor-core'

/**
 * Web's checks of a project's OT migration stage
 * (`overleaf.history.otMigrationStage`) against editor-core's thresholds.
 */

/**
 * @typedef {Object} ProjectHistory
 * @property {number | null} [otMigrationStage]
 */

/**
 * @typedef {Object} Project
 * @property {{ history?: ProjectHistory | null } | null} [overleaf]
 */

/**
 * Whether the project's file tree lives in history: derived from the history
 * snapshot and changed by committing to history-v1, rather than read from
 * mongo and updated per doc.
 *
 * @param {Project} project
 * @return {boolean}
 */
export function fileTreeIsInHistory(project) {
  return historyIsSourceOfTruth(project.overleaf?.history?.otMigrationStage)
}
