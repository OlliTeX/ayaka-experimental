import SplitTestHandler from '../SplitTests/SplitTestHandler.mjs'
import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'

/**
 * The OT migration stage a project this request creates starts at, if any.
 *
 * The split test is at 0% and is overridden per request, which is what lets the e2e
 * suite create a project whose file tree is in history from the start. Read off the
 * referer as well, as the creation endpoints are XHRs from the page carrying it.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @return {Promise<number | undefined>}
 */
export async function otMigrationStageForNewProject(req, res) {
  const createInHistory = await SplitTestHandler.promises.featureFlagEnabled(
    req,
    res,
    'create-in-history',
    { includeReferer: true }
  )
  return createInHistory ? HISTORY_FILE_TREE_STAGE : undefined
}
