import Settings from '@overleaf/settings'
import logger from '@overleaf/logger'
import {
  AddFileOperation,
  EditFileOperation,
  MoveFileOperation,
  type Change,
} from '@overleaf/editor-core'
import { ProjectReferencesQueueProducer } from '@overleaf/messaging'

let producer: ProjectReferencesQueueProducer | undefined

function getProducer(): ProjectReferencesQueueProducer {
  if (!producer) {
    producer = new ProjectReferencesQueueProducer({
      redis: Settings.redis.queue,
    })
  }
  return producer
}

function isBibPathname(pathname: string): boolean {
  return pathname.endsWith('.bib')
}

/** A remove is a move to an empty pathname, so it is covered by the old one. */
function touchesBibFile(change: Change): boolean {
  return change.getOperations().some(operation => {
    if (
      operation instanceof EditFileOperation ||
      operation instanceof AddFileOperation
    ) {
      return isBibPathname(operation.getPathname())
    }
    if (operation instanceof MoveFileOperation) {
      return (
        isBibPathname(operation.getPathname()) ||
        isBibPathname(operation.getNewPathname())
      )
    }
    return false
  })
}

/**
 * Asks web to reindex a history-ot project's references when the changes
 * written to its history touch a bib file.
 *
 * The changes are already in history, so this is not waited on and it does not
 * throw. A request lost to an error costs the project a stale index until it is
 * opened again, which repairs it.
 *
 * @param projectId - the mongo project id, not the history id
 */
export function queueProjectReferencesIndex(
  projectId: string,
  changes: Change[]
): void {
  if (
    !Settings.projectReferencesIndexEnabled ||
    !changes.some(touchesBibFile)
  ) {
    return
  }
  getProducer()
    .queueIndex(projectId, 'history')
    .catch(err => {
      logger.warn(
        { err, projectId },
        'failed to queue project references index'
      )
    })
}
