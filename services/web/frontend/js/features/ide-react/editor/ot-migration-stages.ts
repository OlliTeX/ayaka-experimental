/**
 * Where a project keeps its file tree, as told by the OT migration stage the
 * server reports for it (`ol-otMigrationStage`, also sent to real-time on the
 * join-project response as `overleaf.history.otMigrationStage`).
 */

import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'
import getMeta from '@/utils/meta'

/**
 * The first stage at which a doc's text, tracked changes and comments are a
 * file in the project's history, so the review panel reads ranges from the
 * history snapshot by pathname.
 */
export const HISTORY_DOC_STAGE = 1

/**
 * Whether this project's file tree lives in history, for the code that has no
 * snapshot context to read `historyOt` from.
 *
 * From HISTORY_FILE_TREE_STAGE on the file tree is derived from the history
 * snapshot and changes to it are submitted with `applyHistoryOt`, which real-time
 * forwards to history-v1; below it the tree comes from mongo and updates are
 * per-doc.
 *
 * Read on each call rather than once at import: the stage is fixed for the life of
 * the page, but a test sets the meta tag after loading the module.
 */
export function fileTreeIsInHistory(): boolean {
  return getMeta('ol-otMigrationStage') >= HISTORY_FILE_TREE_STAGE
}
