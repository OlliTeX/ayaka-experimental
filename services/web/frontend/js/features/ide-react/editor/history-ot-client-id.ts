import { v4 as uuid } from 'uuid'
import OError from '@overleaf/o-error'
import {
  AnotherVersionKeptError,
  discardAnotherVersion,
  offlineModeSessionStorage,
  offlineModeSessionStorageAtLogout,
  tabStorageTakesWork,
} from '@/infrastructure/offline-mode-session-storage'
import {
  type EditorSession,
  claimEditorSession,
  noBlobCache,
  noThreadCache,
} from '@/infrastructure/offline-mode'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'
import { fileTreeIsInHistory } from './ot-migration-stages'
import {
  type HistoryOtBackupRecord,
  HistoryOtSessionStorageBackup,
  HistoryOtSessionStorageLastTimestamp,
} from './history-ot-backup'
import { HistoryOtLocalFolders } from './history-ot-local-folders'
import {
  claimSessionLock,
  webLocksAvailable,
} from '@/infrastructure/offline-session-lock'

/**
 * The id of this editor instance, as history knows it.
 *
 * history-v1 recognises a resend by (id, author, timestamp), and timestamps
 * are only distinct within one editor. Without the id, two tabs of one user,
 * or any two anonymous editors, could send changes that look identical.
 * sessionStorage gives one id per tab that survives a reload; an id offline mode
 * claims from the project's pool wins.
 */

const KEY = 'offline-mode.history-ot-client-id'

// Keeps the id stable for the life of the page where sessionStorage cannot be
// read back.
let fallback: string | undefined

/** The id this tab holds, minting and storing one where it has none. */
export function perTabClientId(): string {
  let stored
  try {
    stored = offlineModeSessionStorage.getItem(KEY)
  } catch (err) {
    // TODO(session-storage-errors): a reload does not keep this id, so a change
    // resent after it goes under another, which history does not recognise as
    // a resend.
    // An id may be stored all the same, so one minted here is not written over it.
    debugConsole.error(err)
    fallback ??= uuid()
    return fallback
  }
  if (typeof stored === 'string' && stored) {
    return stored
  }

  fallback ??= uuid()
  try {
    offlineModeSessionStorage.setItem(KEY, fallback)
  } catch (err) {
    // TODO(session-storage-errors): a reload does not keep this id, so a change
    // resent after it goes under another, which history does not recognise as
    // a resend.
    // Kept for this page, which is all a reload loses.
    debugConsole.error(err)
  }
  return fallback
}

/** Let the tab's id go, as logout clears the timestamps it used: the next sign-in mints another. */
export function forgetPerTabClientId() {
  offlineModeSessionStorageAtLogout.removeItem(KEY)
  fallback = undefined
}

/** sessionStorage refuses the work the tab's own session would keep there. */
export class TabStorageRefusedError extends OError {}

/** No Web Locks to hold the tab's id, see `claimTabEditorSession`. */
export class UnsupportedBrowserError extends OError {}

/** As `TabStorageRefusedError`, where the tab already has edits recorded there, or cannot tell: see `EditorSessionProvider` for why the user may not go on. */
export class TabStorageRefusedOverWorkError extends TabStorageRefusedError {}

/** Whether the tab has edits recorded in sessionStorage: a record that cannot be read may hold some. Not its folders: nothing is sent for them. */
function tabKeepsWork(projectId: string): boolean {
  try {
    return HistoryOtSessionStorageBackup.read(projectId) !== null
  } catch (err) {
    debugConsole.error(err)
    return true
  }
}

const WORK_RETRY_MIN = 1_000
const WORK_RETRY_MAX = 30_000

/**
 * The tab's own id, and its work in sessionStorage, which every build has, so that a
 * reload keeps work in flight. Offline mode's durable session replaces it.
 *
 * The work is read here, so that work that cannot be read stops the editor at its
 * loading stage rather than once it has loaded. Not set up where sessionStorage refuses
 * that work: a change is sent only once its record is kept, see `memoryEditorSession`
 * for going without. Set up all the same where offline mode is `takingOver` what the
 * tab kept.
 */
export function tabEditorSession(
  projectId: string,
  { takingOver = false }: { takingOver?: boolean } = {}
): EditorSession {
  let stored = {
    record: HistoryOtSessionStorageBackup.read(projectId),
    lastTimestamp: HistoryOtSessionStorageLastTimestamp.read(projectId),
  }
  // Before the id, which is recorded as it is minted.
  if (!takingOver && !tabStorageTakesWork()) {
    if (tabKeepsWork(projectId)) {
      throw new TabStorageRefusedOverWorkError(
        'sessionStorage refuses the work the tab keeps there'
      )
    }
    throw new TabStorageRefusedError("sessionStorage refuses the tab's work")
  }

  /** The waits of `write`, which a write that lands settles all of, as it holds all of what is unsent. */
  let written: (() => void)[] = []
  let retry: number | undefined
  let retryDelay = WORK_RETRY_MIN
  // Work and folders are written apart, and one landing says nothing of the other.
  let workFailing = false
  let foldersFailing = false
  let failing = false
  const failingListeners = new Set<(failing: boolean) => void>()
  const reportFailing = () => {
    if (failing === (workFailing || foldersFailing)) return
    failing = workFailing || foldersFailing
    for (const listener of failingListeners) listener(failing)
  }

  /** Store the work, retrying until it lands. Returns whether `write` may resolve, see `EditorSession.write`. */
  const storeWork = (): boolean => {
    window.clearTimeout(retry)
    retry = undefined
    const { record, lastTimestamp } = stored
    let landed = record
      ? HistoryOtSessionStorageBackup.write(projectId, record)
      : HistoryOtSessionStorageBackup.remove(projectId)
    // Only with the record that names it: a stale record read back beside a newer
    // timestamp would be stamped after it, and sent again as a change history lacks.
    if (lastTimestamp && landed) {
      landed = HistoryOtSessionStorageLastTimestamp.write(
        projectId,
        lastTimestamp
      )
    }
    workFailing = !landed
    reportFailing()
    if (landed) {
      retryDelay = WORK_RETRY_MIN
      for (const resolve of written.splice(0)) resolve()
    } else {
      retry = window.setTimeout(storeWork, retryDelay)
      retryDelay = Math.min(retryDelay * 2, WORK_RETRY_MAX)
    }
    return landed
  }

  return {
    historyClientId: perTabClientId(),
    durable: false,
    read: () => ({
      record: stored.record,
      ...(stored.lastTimestamp && { lastTimestamp: stored.lastTimestamp }),
    }),
    write: (record, lastTimestamp) => {
      stored = { record, lastTimestamp: lastTimestamp ?? stored.lastTimestamp }
      if (storeWork()) return Promise.resolve()
      return new Promise<void>(resolve => written.push(resolve))
    },
    // sessionStorage writes are synchronous: each has landed or failed by the time it returns.
    flush: async () => {},
    // sessionStorage is per tab, so no other editor's work is ever in reach.
    takeAbandonedWork: async () => ({ now: [], stop: () => {} }),
    watchFailing: listener => {
      failingListeners.add(listener)
      listener(failing)
      return () => failingListeners.delete(listener)
    },
    readLocalFolders: () => HistoryOtLocalFolders.read(projectId),
    writeLocalFolders: pathnames => {
      foldersFailing = !HistoryOtLocalFolders.write(projectId, pathnames)
      reportFailing()
    },
    // No other editor's folders are ever in reach, for the reason its work is not.
    watchLocalFolders: () => () => {},
    // Its caller holds the id's lock, where there is one.
    release: () => {},
    blobs: noBlobCache,
    threads: noThreadCache,
    outbox: null,
  }
}

/**
 * The session of a tab whose sessionStorage refuses its work, where the user chose to go
 * without keeping changes, see `EditorSessionProvider`. Its id is recorded nowhere, so a
 * reload mints another and nothing stored goes out under this one: a change is sent as
 * it is made, and closing or reloading the tab loses what was not sent yet.
 */
export function memoryEditorSession(): EditorSession {
  let record: HistoryOtBackupRecord | null = null
  let lastTimestamp: string | undefined
  let localFolders: string[] = []
  return {
    historyClientId: uuid(),
    durable: false,
    read: () => ({ record, ...(lastTimestamp && { lastTimestamp }) }),
    // Nothing is stored, so nothing stored can bring the work back.
    write: async (next, nextTimestamp) => {
      record = next
      lastTimestamp = nextTimestamp ?? lastTimestamp
    },
    flush: async () => {},
    // Nothing is kept, so no other editor's work is ever in reach.
    takeAbandonedWork: async () => ({ now: [], stop: () => {} }),
    // Nothing is stored, which the page says for as long as it holds the session.
    watchFailing: listener => {
      listener(true)
      return () => {}
    },
    readLocalFolders: () => localFolders,
    writeLocalFolders: pathnames => {
      localFolders = pathnames
    },
    watchLocalFolders: () => () => {},
    // No lock was taken, so there is nothing to give back.
    release: () => {},
    blobs: noBlobCache,
    threads: noThreadCache,
    outbox: null,
  }
}

/** The detached PDF window's: it edits nothing, so it has no id and no work, and asking for either is a bug. */
export function detachedEditorSession(): EditorSession {
  const fail = (): never => {
    throw new Error('the detached PDF window submits nothing')
  }
  return {
    get historyClientId() {
      return fail()
    },
    durable: false,
    read: fail,
    write: fail,
    flush: fail,
    takeAbandonedWork: fail,
    watchFailing: fail,
    readLocalFolders: fail,
    writeLocalFolders: fail,
    watchLocalFolders: fail,
    release: fail,
    // It reads the project's files, but keeps none of them.
    blobs: noBlobCache,
    threads: noThreadCache,
    outbox: null,
  }
}

/** Offline mode could not claim an editor id, so the tab may go on with its own session. */
export class ClaimFailedError extends OError {}

/**
 * The tab's own session, under the lock of its id: a duplicated tab copies sessionStorage,
 * the id and the work with it, and only the lock tells which tab goes on with them. Where
 * another tab holds it, nothing is kept, see `memoryEditorSession`.
 */
export async function claimTabEditorSession(
  projectId: string
): Promise<EditorSession> {
  const session = tabEditorSession(projectId)
  if (!fileTreeIsInHistory()) return session
  if (!webLocksAvailable()) {
    throw new UnsupportedBrowserError('no Web Locks to hold the tab’s id')
  }
  const lease = await claimSessionLock(projectId, session.historyClientId)
  if (!lease) return memoryEditorSession()
  return { ...session, release: () => lease.release() }
}

/**
 * The session to submit under: offline mode's where it claims one, else the tab's own.
 * Rejects where it cannot be settled, see `EditorSessionProvider`.
 */
export async function settleEditorSession(
  projectId: string
): Promise<EditorSession> {
  // A link reader makes no changes: no id to claim, and stored work waits for a writer.
  if (fileTreeIsInHistory() && getMeta('ol-isRestrictedTokenMember')) {
    return memoryEditorSession()
  }
  // Before anything reads what offline mode keeps in sessionStorage.
  discardAnotherVersion()
  let claimed
  try {
    claimed = await claimEditorSession(projectId)
  } catch (err) {
    if (err instanceof AnotherVersionKeptError) throw err
    throw new ClaimFailedError(
      'offline mode could not claim an editor id',
      {},
      err
    )
  }
  return claimed ?? (await claimTabEditorSession(projectId))
}
