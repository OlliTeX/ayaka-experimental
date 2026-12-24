import { userProjectSessionStore } from '@/infrastructure/user-project-session-store'
import { debugConsole } from '@/utils/debugging'

const store = userProjectSessionStore<string[]>(
  'offline-mode.history-ot-folders.'
)
/**
 * Projects whose stored folders could not be read, which a write would replace unseen,
 * so their folders are not kept.
 *
 * TODO(session-storage-errors): no longer needed once the failed read in `read` is
 * handled.
 */
const unread = new Set<string>()
/** Projects whose last folders sessionStorage refused, so the page alone holds them. */
const refused = new Set<string>()

/**
 * The folders of a history-owned file tree that exist only in this session.
 * History has no folder entity, so an empty folder cannot be written, yet has
 * to exist until something is put in it.
 *
 * Kept by the editor session, so a reload does not lose them: here for the tab's own
 * session, and with the editor id by offline mode, so they outlive the tab. Per editor
 * and per user, since no other client sees them. Only while they hold nothing: history
 * has a folder with files.
 */
export const HistoryOtLocalFolders = {
  buildKey: store.buildKey,

  read(projectId: string): string[] {
    let pathnames
    try {
      pathnames = store.read(projectId)
    } catch (err) {
      // TODO(session-storage-errors): the tab shows none of its local folders,
      // without the user being told.
      debugConsole.error(err)
      unread.add(projectId)
      return []
    }
    unread.delete(projectId)
    return Array.isArray(pathnames) ? pathnames : []
  },

  /** Whether they were stored, see `userProjectSessionStore`. */
  write(projectId: string, pathnames: string[]): boolean {
    if (unread.has(projectId)) {
      // Not written over folders it could not read.
      if (pathnames.length === 0) {
        refused.delete(projectId)
        return true
      }
      refused.add(projectId)
      return false
    }
    if (pathnames.length === 0) {
      // Removed rather than stored empty, so a project without local folders
      // leaves nothing behind.
      const removed = store.remove(projectId)
      refused.delete(projectId)
      return removed
    }
    const stored = store.write(projectId, pathnames)
    if (stored) refused.delete(projectId)
    else refused.add(projectId)
    return stored
  },

  clearAll(): void {
    store.clearAll()
    refused.clear()
  },

  /** Whether any project has folders kept here, or folders sessionStorage refused to keep. */
  anyStored(): boolean {
    return store.anyStored() || refused.size > 0
  },
}
