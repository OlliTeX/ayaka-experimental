import {
  offlineModeSessionStorage,
  offlineModeSessionStorageAtLogout,
} from '@/infrastructure/offline-mode-session-storage'
import getMeta from '@/utils/meta'
import { debugConsole } from '@/utils/debugging'

/**
 * A store of one value per project in sessionStorage, which survives a reload
 * and goes with the tab.
 *
 * The key carries the user so that a tab later signed in as somebody else
 * does not read the previous user's record back; `clearAll` takes every
 * user's keys for the same reason.
 *
 * A failed read throws, and a write or removal says whether it landed, so neither is
 * taken for something it is not. `clearAll` and `anyStored` are for logout, and work
 * on any page.
 */
export function userProjectSessionStore<T>(keyPrefix: string) {
  function buildKey(projectId: string): string {
    const userId = getMeta('ol-user_id') ?? 'anonymous'
    return `${keyPrefix}${userId}.${projectId}`
  }

  return {
    buildKey,

    read(projectId: string): T | null {
      return offlineModeSessionStorage.getItem(buildKey(projectId)) as T | null
    },

    /** Whether it was stored: sessionStorage refuses a write once it is full. */
    write(projectId: string, record: T): boolean {
      try {
        offlineModeSessionStorage.setItem(buildKey(projectId), record)
        return true
      } catch (err) {
        debugConsole.error(err)
        return false
      }
    },

    /** Whether it was removed. */
    remove(projectId: string): boolean {
      try {
        offlineModeSessionStorage.removeItem(buildKey(projectId))
        return true
      } catch (err) {
        debugConsole.error(err)
        return false
      }
    },

    clearAll(): void {
      offlineModeSessionStorageAtLogout.removeByPrefix(keyPrefix)
    },

    /** Whether any project has a record stored, regardless of which user's. */
    anyStored(): boolean {
      return offlineModeSessionStorageAtLogout.hasAnyWithPrefix(keyPrefix)
    },
  }
}
