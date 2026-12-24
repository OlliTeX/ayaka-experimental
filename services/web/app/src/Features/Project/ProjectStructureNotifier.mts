import logger from '@overleaf/logger'
import Modules from '../../infrastructure/Modules.mjs'
import { updateProjectStructure } from '../DocumentUpdater/DocumentUpdaterHandler.mjs'
import type { ProjectStructureChanges } from './types'

export type NotifyProjectStructureChangedOptions = {
  /** Who made the change, when a user did. */
  userId?: string
  /** What made the change, for history to record. */
  source?: string
}

/**
 * Reports a change to a project's file tree.
 *
 * Every structural operation goes through here, whatever its origin: the
 * editor, uploads, TPDS-inbound sync, linked file refreshes, git-bridge and
 * project duplication. Something that has to happen on every tree change is
 * therefore wired up once, rather than at each of them.
 */
export async function notifyProjectStructureChanged(
  projectId: string,
  projectHistoryId: string | number,
  changes: ProjectStructureChanges,
  { userId, source }: NotifyProjectStructureChangedOptions = {}
): Promise<void> {
  await updateProjectStructure(
    projectId,
    projectHistoryId,
    userId,
    changes,
    source
  )
  try {
    await Modules.promises.hooks.fire('projectStructureChanged', {
      projectId,
      changes,
    })
  } catch (err) {
    // The operation itself is done; only what watches it failed. Throwing here
    // would report a change that has already been made as having failed.
    logger.warn(
      { err, projectId },
      'failed to notify modules of project structure change'
    )
  }
}
