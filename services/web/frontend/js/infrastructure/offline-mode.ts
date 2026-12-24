/**
 * Offline mode's seam. The durable, cross-tab copy on the device is
 * closed-source and lives in the `offline-mode` module, which registers itself
 * as a page starts (see `offline-mode-module.ts`).
 *
 * Server CE and Server Pro never register it and get `withoutOfflineMode`: the
 * tab's own editor session, without being asked, and no IndexedDB.
 *
 * What offline mode must keep, and what is in scope while it is work in progress:
 * developer-manual/development/code/offline-mode.md, and for coding agents
 * .agents/skills/offline-mode/SKILL.md.
 */

import OError from '@overleaf/o-error'
import {
  HistoryOtSessionStorageBackup,
  HistoryOtSessionStorageLastTimestamp,
  type HistoryOtBackupRecord,
} from '@/features/ide-react/editor/history-ot-backup'
import { OfflineDocBackup } from '@/features/ide-react/editor/offline-doc-backup'
import { forgetPerTabClientId } from '@/features/ide-react/editor/history-ot-client-id'
import { HistoryOtLocalFolders } from '@/features/ide-react/editor/history-ot-local-folders'
import { ConnectionOutageTracker } from '@/features/ide-react/editor/connection-outage-tracker'
import { debugConsole } from '@/utils/debugging'
import type { ThreadId } from '../../../types/review-panel/review-panel'
import type { ReviewPanelCommentThread } from '../../../types/review-panel/comment-thread'

/** `BlobCache.hold` refusing content the device has no room for, short of the room kept for the record of unsent work. */
export class NoRoomToHoldError extends OError {
  constructor(cause?: unknown) {
    super('no room on the device to hold this content', {}, cause)
  }
}

/** Blob content, as the editor reads and writes it. */
type BlobValue = Blob | ArrayBuffer | string

/** Blob content a session keeps on the device, so a later read has it without the network. */
export type BlobCache = {
  /** The largest blob kept: one larger is always fetched. */
  largestKept(): number
  /** What the device holds, or nothing where it holds none or cannot be read. */
  read(hash: string): Promise<Uint8Array | undefined>
  keep(hash: string, value: BlobValue): Promise<void>
  /** Let go of every cached blob but these; held content stays. */
  keepOnly(hashes: Set<string>): Promise<void>
  /** Whether `hold` may be used: an upload this session cannot hold goes to the server. */
  readonly holdsUploads: boolean
  hold(contents: { hash: string; bytes: Uint8Array }[]): Promise<void>
  /** Unlike `read`, rejects where the device cannot be read: nothing means nothing is held. */
  readHeld(hash: string): Promise<Uint8Array | undefined>
  /** Whether the device holds it, which decides whether its file opens offline. */
  isStored(hash: string): boolean
  onStoredChanged(listener: () => void): () => void
}

export const noBlobCache: BlobCache = {
  largestKept: () => 0,
  read: async () => undefined,
  keep: async () => {},
  keepOnly: async () => {},
  holdsUploads: false,
  hold: async () => {
    throw new Error('this session holds no content')
  },
  readHeld: async () => undefined,
  isStored: () => false,
  onStoredChanged: () => () => {},
}

export type StoredThreads = Record<ThreadId, ReviewPanelCommentThread>

/** The comment threads a session keeps on the device for its user, so a load offline can show them. */
export type ThreadCache = {
  /** Nothing where none are kept; rejects where they cannot be read. */
  read(): Promise<StoredThreads | undefined>
  /** Replace what is kept; rejects where the device refused them. */
  keep(threads: StoredThreads): Promise<void>
}

/** A comment message written here that chat may not have yet. */
export type QueuedCommentMessage = {
  /** Minted here, so that chat stores it once however often it is sent. */
  id: string
  threadId: string
  content: string
  createdAt: number
  /** Sent with an earlier content, so what is left to send is the edit. */
  sent?: boolean
  /** Sent at least once, so chat may have it whatever the answer was. */
  offered?: boolean
  /** Deleted here after it was sent, so what is left to send is the deletion. */
  deleted?: boolean
  /** Refused by chat for good, and kept until the user has seen its text. */
  refused?: boolean
  /** Deleted through the route for deleting one's own messages. */
  ownMessage?: boolean
  /** The edit or deletion of a message chat had before it was queued: nothing to show where chat no longer has it. */
  fromChat?: boolean
}

export type QueuedRemoval = Pick<
  QueuedCommentMessage,
  'id' | 'threadId' | 'createdAt' | 'ownMessage'
>

/** After a send: nothing left of it, more to send, or deleted here while it was on its way. */
export type SettledSend = 'done' | 'more' | 'gone'

/**
 * The comment messages a session keeps on the device until chat has them, for its
 * user, readable by any tab of theirs. Every change is made in one transaction from
 * what is stored, so tabs that share it do not write over each other.
 */
export type CommentOutbox = {
  /** Rejects where it cannot be read. */
  list(): Promise<QueuedCommentMessage[]>
  /** Resolves once stored, before which the message is not shown as written. */
  add(message: QueuedCommentMessage): Promise<void>
  /** Queues the edit of a message chat has where it is not queued. False where it cannot be edited: deleted or refused. */
  edit(message: QueuedCommentMessage): Promise<boolean>
  /** Queues the deletion of a message chat may have. False where it was refused. */
  remove(message: QueuedRemoval): Promise<boolean>
  /** Keeps what was refused, until the user has seen it. */
  removeThread(threadId: string): Promise<void>
  /** After chat took `content` under `id`: let go of it, or say what changed meanwhile. */
  settle(id: string, content: string): Promise<SettledSend>
  /** Whether it is still queued, once stored that it is being sent, before it is. */
  offer(id: string): Promise<boolean>
  refuse(id: string): Promise<void>
  forget(id: string): Promise<void>
  /** Only those named: the user may not have seen others refused since. */
  forgetRefused(ids: string[]): Promise<void>
}

/** The cache of a session that keeps nothing on the device. */
export const noThreadCache: ThreadCache = {
  read: async () => undefined,
  keep: async () => {},
}

/** Work another editor of this user's left unsent, for this tab to send under that editor's id. */
export type AbandonedWork = {
  historyClientId: string
  record: HistoryOtBackupRecord
  /** The timestamp of the last change that editor offered history; see `EditorSession.write`. */
  lastTimestamp?: string
  /** As `EditorSession.write`; a `null` record also gives the id back. */
  persist(
    record: HistoryOtBackupRecord | null,
    lastTimestamp?: string,
    released?: string[]
  ): Promise<void>
  flush(): Promise<void>
  /** Give the id back, keeping what is left for the next tab. */
  release(): void
}

/** The id this editor submits under, settled before it connects, and where it keeps the work history has not taken. */
export type EditorSession = {
  historyClientId: string
  /** Whether the work is kept where a later tab can resume it, not just this one. */
  durable: boolean
  /** The work this session holds unsent, and the timestamp of its last change: what an earlier editor under this id left, until this one writes. */
  read(): {
    record: HistoryOtBackupRecord | null
    lastTimestamp?: string
  }
  /**
   * Keep the work not yet sent, `null` once it all has been, and the timestamp of the
   * last change offered, which outlives the work: one left out keeps the stored one.
   *
   * Resolves once storage holds this record or a later one. Until then none of it may be
   * sent: a load stamps work stored as never offered afresh, so history would take what
   * was sent meanwhile twice, and a change storage has not named leaves the id's last
   * timestamp behind it, for the next editor under the id to stamp after. A session that
   * keeps nothing resolves at once, as its id is recorded nowhere.
   *
   * Held content history now has is let go of with the next record write.
   */
  write(
    record: HistoryOtBackupRecord | null,
    lastTimestamp?: string,
    released?: string[]
  ): Promise<void>
  /** Wait for the writes made so far to have landed, or for one of them to have failed. */
  flush(): Promise<void>
  /** Work this user's editors that have gone left unsent; those still open are waited out, and handed to `onLater` once gone. */
  takeAbandonedWork(
    onLater: (work: AbandonedWork) => void
  ): Promise<{ now: AbandonedWork[]; stop: () => void }>
  /** Told now and on every change whether writes are failing, so work made now could be lost with the tab. */
  watchFailing(listener: (failing: boolean) => void): () => void
  /** The folders made here that have nothing in them yet, as this session keeps them; see `HistoryOtLocalFolders`. */
  readLocalFolders(): string[]
  writeLocalFolders(pathnames: string[]): void
  /** Told of folders taken over from an editor that has gone, to add to this session's own. */
  watchLocalFolders(listener: (adopted: string[]) => void): () => void
  /** Give the id back for a later tab to claim, and close the storage, once what this session holds has been stored. */
  release(): void
  /** Blob content kept where the session keeps its work. */
  blobs: BlobCache
  /** Comment threads kept where the session keeps its work. */
  threads: ThreadCache
  /** Comment messages kept until sent, where the session keeps its work; none where it keeps nothing, and they are sent as they are written. */
  outbox: CommentOutbox | null
}

type OfflineMode = {
  ensurePersistence(): Promise<boolean>
  /**
   * Null where offline mode sets nothing up: below the stage that keeps one, without Web
   * Locks, or with storage switched off. Rejects where storage did not answer, for the
   * user to retry or go without.
   */
  claimEditorSession(projectId: string): Promise<EditorSession | null>
  destroyAllOfflineStorage(): Promise<boolean>
  logOutDiscardingLocalWork(
    form: HTMLFormElement,
    messages: { discardsUnsentWork: string; incompleteWipe: string },
    prompts?: {
      confirm?: (message: string) => boolean
      notify?: (message: string) => void
    }
  ): Promise<void>
}

/**
 * What every build gets before registration, or without it. Exported for
 * tests of what CE and Server Pro get, since this repo carries the module.
 */
export const withoutOfflineMode: OfflineMode = {
  // Nothing is stored, so there is nothing eviction could take, and nobody to tell.
  ensurePersistence: async () => true,
  // The id stays the tab's own, which is what it is below the stage that keeps one.
  claimEditorSession: async () => null,
  // Nothing was kept, so it is all gone already.
  destroyAllOfflineStorage: async () => true,
  // The synchronous, per-tab stores every build keeps. Nothing here can be left
  // half-wiped, but the history-OT backup is real work and is still asked about first.
  logOutDiscardingLocalWork: async (
    form,
    messages,
    { confirm = window.confirm.bind(window) } = {}
  ) => {
    try {
      if (
        (HistoryOtSessionStorageBackup.anyStored() ||
          HistoryOtLocalFolders.anyStored()) &&
        !confirm(messages.discardsUnsentWork)
      ) {
        return
      }
    } catch (err) {
      // TODO(session-storage-errors): unknown is treated as none, so the tab's work goes
      // without asking. Ask instead, as offline mode's logout does.
      debugConsole.error(err)
    }
    // Independently: one store throwing says nothing about the others.
    for (const clear of [
      () => OfflineDocBackup.clearAll(),
      () => HistoryOtSessionStorageBackup.clearAll(),
      () => HistoryOtSessionStorageLastTimestamp.clearAll(),
      () => forgetPerTabClientId(),
      () => HistoryOtLocalFolders.clearAll(),
      () => ConnectionOutageTracker.clearAll(),
    ]) {
      try {
        clear()
      } catch (err) {
        // TODO(session-storage-errors): logout goes on, leaving this store's keys
        // in the tab, without telling the user.
        debugConsole.error(err)
      }
    }
    form.submit()
  },
}

let offlineMode: OfflineMode = withoutOfflineMode

/** Called by the module as a page starts, before anything below is read. */
export function registerOfflineMode(module: OfflineMode) {
  offlineMode = module
}

/** Whether this build keeps anything on the device at all. */
export function offlineModeAvailable() {
  return offlineMode !== withoutOfflineMode
}

// Read through on every call rather than bound once, as registration happens after
// this module is first imported.
export const ensurePersistence = () => offlineMode.ensurePersistence()
export const claimEditorSession = (projectId: string) =>
  offlineMode.claimEditorSession(projectId)
export const destroyAllOfflineStorage = () =>
  offlineMode.destroyAllOfflineStorage()
export const logOutDiscardingLocalWork = (
  form: HTMLFormElement,
  messages: { discardsUnsentWork: string; incompleteWipe: string },
  prompts?: {
    confirm?: (message: string) => boolean
    notify?: (message: string) => void
  }
) => offlineMode.logOutDiscardingLocalWork(form, messages, prompts)
