import { debugConsole } from '@/utils/debugging'

/**
 * Which tab an editor id belongs to: two editors sharing one would read each other's changes as acks of their own. Web Locks is released by the browser when a tab goes, crash included, so there is no stale lock to time out.
 */

function lockName(projectId: string, historyClientId: string) {
  return `offline-session:${projectId}:${historyClientId}`
}

export type SessionLease = {
  /** Not needed on close: the browser releases it either way. */
  release(): void
}

/** Null where another tab holds it, and where there are no Web Locks at all. */
export async function claimSessionLock(
  projectId: string,
  historyClientId: string
): Promise<SessionLease | null> {
  return await request(projectId, historyClientId, { ifAvailable: true })
}

/** Web Locks announces nothing, so waiting is how a tab finds out another has gone. */
export async function awaitSessionLock(
  projectId: string,
  historyClientId: string
): Promise<SessionLease | null> {
  return await request(projectId, historyClientId, {})
}

/**
 * A declined claim looks the same as one another tab holds. Firefox before 96 and Safari
 * before 15.4 have none, see `UnsupportedBrowserError`.
 */
export function webLocksAvailable(): boolean {
  return Boolean(window.navigator.locks)
}

async function request(
  projectId: string,
  historyClientId: string,
  { ifAvailable = false }: { ifAvailable?: boolean }
): Promise<SessionLease | null> {
  const locks = window.navigator.locks
  if (!locks) {
    debugConsole.warn('no Web Locks: not claiming an offline session')
    return null
  }

  // Awaited inside the callback, which is what keeps the lock held: a callback that
  // returned would hand it straight back.
  const held = Promise.withResolvers<void>()
  const granted = Promise.withResolvers<SessionLease | null>()

  locks
    .request(
      lockName(projectId, historyClientId),
      { mode: 'exclusive', ifAvailable },
      lock => {
        if (!lock) {
          // Held elsewhere, and `ifAvailable` asked for that answer now.
          granted.resolve(null)
          return Promise.resolve()
        }
        granted.resolve({ release: () => held.resolve() })
        return held.promise
      }
    )
    .catch(err => {
      // Rejects only before the callback ran, so nothing has been resolved yet.
      granted.reject(err)
    })

  return await granted.promise
}
