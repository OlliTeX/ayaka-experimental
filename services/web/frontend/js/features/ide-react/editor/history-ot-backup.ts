import { userProjectSessionStore } from '@/infrastructure/user-project-session-store'
import type { RawLoadedOperation } from '@overleaf/editor-core/lib/types'

/**
 * The project-level history-OT work a reload would otherwise discard: the
 * in-flight change and `pending` are already applied to the local snapshot,
 * which a reload rebuilds from the server.
 *
 * No snapshot is kept (it is refetched on load and too big to store), only
 * what is needed to rebase the operations onto a fresh one and resend the
 * in-flight change under its original timestamp. Written unconditionally, not
 * only offline: a reload a second after a submit on a good connection has to
 * survive too.
 *
 * Kept by the tab's own editor session, see `tabEditorSession`, so it does not outlive
 * the tab; offline mode's durable session keeps the same record shape instead.
 */

/** An attempt to send a change that failed without history refusing it. */
export type HistoryOtSubmitFailure = {
  /** When the failure was reported, as an ISO date. */
  timestamp: string
  message: string
  /** real-time's code, or the one the HTTP submit maps its status to. */
  code?: string
  /** The HTTP status, for a change sent over HTTP. */
  status?: number
}

/** Local work, as a record stores it. */
export type HistoryOtBackupWork = {
  operations: RawLoadedOperation[]
  /**
   * How long the work had waited to reach history when it was stored, by the page's
   * monotonic clock. That restarts with the page, so the restoring page adds the time
   * since `storedAt`; see `LocalWork.sinceFor`.
   */
  waitedMs: number
  /** When the work was stored, by the system clock: what `waitedMs` is measured up to. */
  storedAt: string
  /** When the last of the operations was made, as a wall-clock date: what a change made of them is stamped with. */
  stoppedAt: string
}

/** The change the server has been offered, as a record stores it. */
export type HistoryOtBackupOutstanding = HistoryOtBackupWork & {
  timestamp: string
  /** The last failure reported for it; none for an attempt that got no answer. */
  lastFailure?: HistoryOtSubmitFailure
}

export type HistoryOtBackupRecord = {
  /**
   * The version the operations below are built on, and therefore the version to
   * fetch the intervening changes from when restoring.
   */
  baseVersion: number
  /**
   * The change the server has been offered, or null if none is in flight or
   * the server settled it (it will never be written). Its timestamp is kept so
   * a resend is recognised rather than applied twice.
   */
  outstanding: HistoryOtBackupOutstanding | null
  /** Work composed while the change above was in flight; never sent, so no identity. */
  pending: HistoryOtBackupWork | null
}

/** `stoppedAt`, or just after `lastTimestamp` where that is no earlier: an editor never reuses a timestamp. */
export function changeTimestamp(stoppedAt: Date, lastTimestamp?: Date): Date {
  if (lastTimestamp && stoppedAt <= lastTimestamp) {
    return new Date(lastTimestamp.getTime() + 1)
  }
  return stoppedAt
}

const backup = userProjectSessionStore<HistoryOtBackupRecord>(
  'offline-mode.history-ot-backup.'
)
/** Projects whose last record sessionStorage refused, so the page alone holds it. */
const refused = new Set<string>()

export const HistoryOtSessionStorageBackup = {
  buildKey: backup.buildKey,

  read(projectId: string): HistoryOtBackupRecord | null {
    return backup.read(projectId)
  },

  /** Whether it was stored, see `userProjectSessionStore`. */
  write(projectId: string, record: HistoryOtBackupRecord): boolean {
    const stored = backup.write(projectId, record)
    if (stored) refused.delete(projectId)
    else refused.add(projectId)
    return stored
  },

  /** Whether it was removed, see `userProjectSessionStore`. */
  remove(projectId: string): boolean {
    const removed = backup.remove(projectId)
    if (removed) refused.delete(projectId)
    return removed
  },

  clearAll(): void {
    backup.clearAll()
    refused.clear()
  },

  /** Whether any project has work kept here, or work sessionStorage refused to keep. */
  anyStored(): boolean {
    return backup.anyStored() || refused.size > 0
  },
}

/**
 * The timestamp of this tab's editor's last change, which every later change is
 * stamped after. Beside the record, not in it, as it outlives the work.
 */
export const HistoryOtSessionStorageLastTimestamp =
  userProjectSessionStore<string>('offline-mode.history-ot-last-timestamp.')
