import {
  AddFileOperation,
  BinaryFileData,
  Change,
  EditFileOperation,
  LazyStringFileData,
  MoveFileOperation,
  Operation,
  editorChangeIdentity,
  editorChangeIdentityOf,
  isSameEditorChange,
  nextChangeLength,
} from '@overleaf/editor-core'
import type {
  RawHashedChange,
  RawLoadedChange,
  RawLoadedOperation,
  RawHashedFile,
  RawHashedOperation,
} from '@overleaf/editor-core/lib/types'
import OError from '@overleaf/o-error'
import { debugConsole } from '@/utils/debugging'
import {
  changeTimestamp,
  type HistoryOtBackupRecord,
  type HistoryOtBackupWork,
  type HistoryOtSubmitFailure,
} from './history-ot-backup'

/**
 * The client half of project-level history-OT.
 *
 * One change is outstanding at a time; anything created while it is in flight
 * accumulates in `pending`, composed down to one operation per file. Remote
 * changes are transformed into both, so the client and the server rebase against
 * the same sequence in the same order and therefore agree on the result — which is
 * why the server only has to tell us the version a change landed at, never the
 * rebased operations.
 */

/** How long to wait for an acknowledgement before resending. */
export const INFLIGHT_TIMEOUT = 10_000

/**
 * How long local operations accumulate before being sent, as in `ShareJsDoc`:
 * a burst of keystrokes becomes one change rather than one per character.
 * Shorter once somebody else is editing, when latency matters more than
 * volume.
 */
export const SINGLE_USER_FLUSH_DELAY = 2_000
export const MULTI_USER_FLUSH_DELAY = 500

/**
 * How long to wait for changes we know we are missing to arrive on the socket
 * before fetching them instead. They were published, so they usually turn up.
 */
export const GAP_FILL_TIMEOUT = 10_000

/**
 * The `code`s real-time puts on a submit failure that a later attempt could
 * resolve.
 *
 * An allowlist, so an unrecognised code is fatal: resending a change history
 * refused never succeeds, while an error modal on a case we could have ridden
 * out is loud and recoverable.
 */
const RETRYABLE_SUBMIT_CODES = new Set([
  'HistoryTimeout',
  'HistoryUnavailable',
  // A resend can arrive while a reconnect is still re-joining the project.
  'NotJoined',
])

/** What to keep of a failed submit. */
export function toSubmitFailure(error: any): HistoryOtSubmitFailure {
  return {
    timestamp: new Date().toISOString(),
    message: error?.message ?? String(error),
    ...(error?.code && { code: error.code }),
    ...(error?.status && { status: error.status }),
  }
}

function isRetryableSubmitError(error: any): boolean {
  return RETRYABLE_SUBMIT_CODES.has(error?.code)
}

/**
 * The code real-time puts on a change the server will not take from this
 * client. The one failure the work is kept for, rather than resent or given up.
 */
const NOT_ALLOWED_SUBMIT_CODE = 'ChangeNotAllowed'

function isRefusedSubmitError(error: any): boolean {
  return error?.code === NOT_ALLOWED_SUBMIT_CODE
}

/**
 * Thrown when work is submitted to a client that has already given up. The
 * caller has applied the operations locally, so a quiet return would leave
 * them in the snapshot with nothing on its way to history.
 */
export class HistoryOtClientStoppedError extends OError {
  constructor() {
    super('history-ot client has stopped')
  }
}

/** An operation adds a file history would not take. */
export class HistoryOtFileWithoutHashError extends OError {
  constructor(pathname: string) {
    super('history-ot: a file was added without a hash', { pathname })
  }
}

export type ApplyStatus = 'applied' | 'dedupe' | 'no-op'

export type ApplyResult = {
  status: ApplyStatus
  latestVersion: number
}

/**
 * What the client sends: only `operations` and `timestamp`, with files added
 * by hash. real-time stamps `v2Authors` and `origin`, and its schema rejects
 * the rest.
 */
export type SubmittedChange = Pick<RawHashedChange, 'operations' | 'timestamp'>

/**
 * Whether history will take a file added like this: it needs a blob hash and a
 * variant that says whether it is text, which rules out `HashFileData` and a
 * `LazyStringFileData` holding operations of its own (it withholds its hash).
 */
function addsFileByHash(operation: AddFileOperation): boolean {
  const { data } = operation.getFile()
  if (data instanceof BinaryFileData) return true
  return data instanceof LazyStringFileData && data.getHash() != null
}

/**
 * A local operation as the backup record keeps it, with its file loaded. The
 * cast holds because `submit` refuses any other kind of added file before it
 * is stored.
 */
/** Whether operations only add files, each maybe over a file it removes first, as uploads do. */
function addsFilesOnly(operations: Operation[]): boolean {
  return operations.every((operation, index) => {
    if (operation instanceof AddFileOperation) return true
    const next = operations[index + 1]
    return (
      operation instanceof MoveFileOperation &&
      operation.isRemoveFile() &&
      next instanceof AddFileOperation &&
      next.getPathname() === operation.getPathname()
    )
  })
}

function toLoadedOperation(operation: Operation): RawLoadedOperation {
  // An operation and its raw form are separate unions to the checker.
  return operation.toRaw() as RawLoadedOperation
}

/**
 * A local operation in the form history takes it: an added file by its hash
 * alone. History refuses a change that sends the lengths, which the local
 * snapshot keeps.
 */
export function toHashedOperation(operation: Operation): RawHashedOperation {
  if (!(operation instanceof AddFileOperation)) {
    return operation.toRaw() as RawHashedOperation
  }
  const file = operation.getFile()
  const hash = file.getHash()
  if (hash == null) {
    throw new HistoryOtFileWithoutHashError(operation.getPathname())
  }
  const hashed: RawHashedFile = { hash }
  const rangesHash = file.getRangesHash()
  if (rangesHash != null) hashed.rangesHash = rangesHash
  const metadata = file.getMetadata()
  if (metadata != null) hashed.metadata = metadata
  return { pathname: operation.getPathname(), file: hashed }
}

/** Local operations, with when the first and the last of them were made. */
class LocalWork {
  /**
   * When the first of the operations was made, on this page's `performance.now()` timeline.
   * The unsaved-changes UI measures how long the work has waited on the same timeline.
   */
  readonly since: number

  /**
   * When the last of the operations was made, by the system clock, which a change made
   * of them is stamped with: `performance.now()` stops while the system sleeps.
   */
  stoppedAt: Date

  constructor(
    public operations: Operation[],
    since: number = performance.now(),
    stoppedAt: Date = new Date()
  ) {
    this.since = since
    this.stoppedAt = stoppedAt
  }

  /** Where work stored at `storedAt` after waiting `waitedMs` began, on this page's timeline: the wait goes on across the time since it was stored. */
  static sinceFor(waitedMs: number, storedAt: Date): number {
    return performance.now() - waitedMs - (Date.now() - storedAt.getTime())
  }

  static fromStored(work: HistoryOtBackupWork): LocalWork {
    return new LocalWork(
      work.operations.map(raw => Operation.fromRaw(raw)),
      LocalWork.sinceFor(work.waitedMs, new Date(work.storedAt)),
      new Date(work.stoppedAt)
    )
  }

  toStored(): HistoryOtBackupWork {
    return {
      operations: this.operations.map(toLoadedOperation),
      waitedMs: performance.now() - this.since,
      storedAt: new Date().toISOString(),
      stoppedAt: this.stoppedAt.toISOString(),
    }
  }
}

/** The one change in flight, which is local work the server has been offered. */
class OutstandingChange extends LocalWork {
  /** Stable across resends: it is part of how the server recognises a resend. */
  readonly timestamp: Date

  baseVersion: number

  /**
   * The head version reported when the server told us this change will never be
   * written, or null while it is still in play. It is what we have to reach before
   * the change can be let go: until then, changes still to arrive have to be
   * transformed against it.
   */
  settledAtVersion: number | null = null

  /** The most recent failure reported for it while it waits to be offered again. */
  lastFailure?: HistoryOtSubmitFailure

  /** Whether it waits for storage to name it, see `promotePending`, before it is offered. */
  held = false

  constructor(
    work: LocalWork,
    timestamp: Date,
    baseVersion: number,
    lastFailure?: HistoryOtSubmitFailure
  ) {
    super(work.operations, work.since, work.stoppedAt)
    this.timestamp = timestamp
    this.baseVersion = baseVersion
    this.lastFailure = lastFailure
  }
}

export type HistoryOtProjectClientOptions = {
  /** The signed-in user, or null when anonymous, as history records it. */
  userId: string | null
  /** This tab's, see `settleEditorSession`; another editor's for sending the work it left. */
  historyClientId: string
  /** The stored timestamp of the editor's last change, which every change of this client is stamped after. */
  lastTimestamp?: Date
  /** Submits a change and resolves with the server's outcome. */
  submit: (change: SubmittedChange, baseVersion: number) => Promise<ApplyResult>
  /**
   * Applies a remote change, already transformed past the local work, to the
   * snapshot and file tree. Apply with `strict: true`: an operation the
   * snapshot cannot apply means it has diverged from history.
   */
  applyRemote: (change: Change) => void
  /** Fetches everything after `since`, for a gap we cannot wait out. */
  fetchSince: (since: number) => Promise<void>
  /**
   * Reports that the client has stopped for good: the editor holds work history
   * will never accept, or a snapshot that no longer matches it. Show it; do
   * not retry.
   */
  onFatalError: (error: Error) => void
  /**
   * Reports that the server will not take the change, and that the client has
   * stopped, keeping the stored record for the user to decide on.
   */
  onRefused: (error: Error) => void
  /**
   * Stores the work a reload would discard, or removes it when `null`, with the
   * timestamp of the last change offered. Resolves as `EditorSession.write` does.
   *
   * Called after anything that moves the version or the local operations, not
   * only on submit: a record with a stale base would have a reload resend
   * rebased operations against it, which the server cannot detect.
   */
  persist: (
    record: HistoryOtBackupRecord | null,
    lastTimestamp?: string
  ) => Promise<void>
  /**
   * Reports whether local work is still on its way to history, each time the
   * answer changes (so never for a client that starts with nothing). A settled
   * change counts as nothing outstanding. After a refusal, also true until
   * storage holds the kept record: leaving before then would lose it.
   *
   * Docs have no acknowledgement of their own, their edits being part of a
   * project change, so this drives the saved indicator, the flush before a
   * compile and the warning on leaving the page.
   */
  onSaveStateChange: (hasUnsavedChanges: boolean) => void
  /**
   * Reports that the server answered a change of ours, whatever the outcome.
   *
   * For the edit watchdog, which reports lost edits after a minute without an
   * answer: under continuous typing `onSaveStateChange` never reports saved.
   */
  onServerAnswer: () => void
  /** Our outstanding change found already in history, whose answer this client never saw. */
  onOwnChangeLanded?: (operations: Operation[]) => void
  /** Time uploads have spent on their way since `since`, which is not waiting. Nothing before `oldest` is asked about again. */
  uploadTimeSince?: (since: number, oldest: number) => number
}

/**
 * Whether two operations can be swapped without changing the result: only
 * edits to different files, as `Snapshot.editFile` touches just the file it
 * names. Anything else counts as interacting. Stopping too early costs one
 * operation; stopping too late sends a change that is not what the user did.
 */
function commutes(a: Operation, b: Operation): boolean {
  return (
    a instanceof EditFileOperation &&
    b instanceof EditFileOperation &&
    a.getPathname() !== b.getPathname()
  )
}

export class HistoryOtProjectClient {
  private version: number
  private outstanding: OutstandingChange | null = null
  /** Work composed since the last change was sent, or null while there is none. */
  private pending: LocalWork | null = null
  /** What `nextChangeLength` left of `pending` behind the change it cut, while it is. */
  private cutFrom: LocalWork | null = null
  /** The last state reported to `onSaveStateChange`, so that only changes are. */
  private reportedUnsaved = false
  /** The promise of the last record handed to `persist`. */
  private lastWrite: Promise<void> = Promise.resolve()
  /** Set while work a refusal kept has yet to reach storage. */
  private awaitingStorage = false
  /**
   * Changes that arrived before the version they apply at. `null` marks our own
   * acknowledgement, which carries no operations.
   */
  private queued = new Map<number, RawLoadedChange | null>()
  private inflightTimer: number | undefined
  private gapFillTimer: number | undefined
  private flushTimer: number | undefined
  private flushDelay = SINGLE_USER_FLUSH_DELAY
  /**
   * Set once the client has stopped, whether it gave up or the editor let it go.
   * Every entry point is a no-op after that.
   */
  private stopped = false
  private readonly historyClientId: string
  /** The timestamp of the last change this editor offered history, stored beside the record by `persist`. */
  private lastTimestamp?: Date

  constructor(
    version: number,
    private readonly options: HistoryOtProjectClientOptions
  ) {
    this.version = version
    this.historyClientId = options.historyClientId
    this.lastTimestamp = options.lastTimestamp
  }

  getVersion() {
    return this.version
  }

  hasUnsavedChanges() {
    return (
      this.outstanding !== null || this.pending !== null || this.awaitingStorage
    )
  }

  /**
   * When the oldest unsent work began waiting, while a change is on its way, or null while
   * none is: the unsaved-changes lock reads this first, and edits queued behind an upload
   * can be older than it.
   *
   * A settled change is not waiting for anything -- it will never be written -- so it
   * reports nothing, as it does to `persist`.
   */
  getOutstandingSince(): number | null {
    if (!this.outstanding || this.outstanding.settledAtVersion !== null) {
      return null
    }
    const outstanding = this.waitingSince(this.outstanding)
    const pending = this.getPendingSince()
    return pending === null ? outstanding : Math.min(outstanding, pending)
  }

  /** When the oldest work still to be sent was submitted, or null while there is none. */
  getPendingSince(): number | null {
    return this.pending ? this.waitingSince(this.pending) : null
  }

  /** Uploads do not count as waiting while a request is on its way; other work waits from when it was made. */
  private waitingSince({ operations, since }: LocalWork): number {
    if (!addsFilesOnly(operations)) return since
    const oldest = Math.min(
      this.outstanding?.since ?? since,
      this.pending?.since ?? since
    )
    return since + (this.options.uploadTimeSince?.(since, oldest) ?? 0)
  }

  /**
   * Store what a reload would lose, or clear the record when there is nothing left.
   *
   * A settled outstanding change is treated as nothing: it will never be written, so
   * a reload has nothing to offer again — and after the reload the fresh snapshot
   * already reflects whatever happened instead of it.
   *
   * TODO: it is still what the user typed, and it goes without being shown. A change
   * history refused, and `dropIfSettled` letting go of it, should offer its content
   * back the way the per-doc path does before anything drops it.
   */
  private persist(): Promise<void> {
    // The record belongs to whichever client restores from it next.
    if (this.stopped) return Promise.resolve()
    const outstanding =
      this.outstanding?.settledAtVersion === null ? this.outstanding : null
    // What a reload would lose is also what is still on its way to history, so the
    // two are answered from the same state rather than from separate rules that
    // could disagree about a settled change.
    const unsaved = !!outstanding || !!this.pending
    const written = this.options.persist(
      unsaved
        ? {
            baseVersion: outstanding?.baseVersion ?? this.version,
            outstanding: outstanding && {
              ...outstanding.toStored(),
              timestamp: outstanding.timestamp.toISOString(),
              lastFailure: outstanding.lastFailure,
            },
            pending: this.pending?.toStored() ?? null,
          }
        : null,
      this.lastTimestamp?.toISOString()
    )
    this.lastWrite = written
    this.reportSaveState(unsaved)
    return written
  }

  private reportSaveState(unsaved: boolean) {
    if (unsaved !== this.reportedUnsaved) {
      this.reportedUnsaved = unsaved
      this.options.onSaveStateChange(unsaved)
    }
  }

  /**
   * Rebuild the local work a reload discarded, and offer the in-flight change again.
   *
   * Construct the client at the fetched snapshot's version, then pass the
   * stored record and the changes at `record.baseVersion … version - 1`. They
   * are already in the snapshot, so they only rebase the restored work (hence
   * not `onRemoteChange`). One that is the record's own change landed before
   * the reload, and is dropped.
   *
   * Returns the surviving operations, rebased onto the snapshot's version.
   * **The caller must apply them** before anything else touches the snapshot.
   *
   * A restore that throws leaves the client stopped and the record as it was,
   * for the next load to try again.
   */
  restoreFrom(
    record: HistoryOtBackupRecord,
    intervening: RawLoadedChange[]
  ): Operation[] {
    try {
      return this.restore(record, intervening)
    } catch (error) {
      this.destroy()
      throw error
    }
  }

  private restore(
    record: HistoryOtBackupRecord,
    intervening: RawLoadedChange[]
  ): Operation[] {
    if (this.hasUnsavedChanges()) {
      throw new Error('restore must happen before any local work')
    }
    const expected = this.version - record.baseVersion
    if (intervening.length !== expected) {
      // A partial set would rebase onto a version that never existed.
      throw new Error(
        `restore needs the changes from ${record.baseVersion} to ${this.version}: expected ${expected}, got ${intervening.length}`
      )
    }

    this.outstanding =
      record.outstanding &&
      new OutstandingChange(
        LocalWork.fromStored(record.outstanding),
        new Date(record.outstanding.timestamp),
        record.baseVersion,
        record.outstanding.lastFailure
      )
    this.pending = record.pending && LocalWork.fromStored(record.pending)
    // The record can name a change after the timestamp kept beside it, and every later
    // change is stamped after both.
    if (
      this.outstanding &&
      !(this.lastTimestamp && this.lastTimestamp >= this.outstanding.timestamp)
    ) {
      this.lastTimestamp = this.outstanding.timestamp
    }

    for (const raw of intervening) {
      if (this.isOurs(raw)) {
        this.ownChangeLanded()
        continue
      }
      this.transformAgainst(raw.operations.map(op => Operation.fromRaw(op)))
    }

    const restored = [
      ...(this.outstanding?.operations ?? []),
      ...(this.pending?.operations ?? []),
    ].filter(operation => !operation.isNoOp())

    if (this.outstanding) {
      this.outstanding.baseVersion = this.version
      this.send()
    } else {
      this.promotePending()
    }
    this.persist()
    return restored
  }

  /**
   * Offer local operations, to be sent at the end of the debounce window. They
   * are stored straight away, so a reload mid-burst does not lose them.
   *
   * @throws {HistoryOtClientStoppedError} if the client has already given up
   * @throws {HistoryOtFileWithoutHashError} if a file is added other than by
   *   hash
   */
  submit(operations: Operation[]) {
    if (this.stopped) throw new HistoryOtClientStoppedError()
    if (operations.length === 0) return
    // Validate every operation before storing any, so refused work never
    // enters the buffer.
    for (const operation of operations) {
      if (operation instanceof AddFileOperation && !addsFileByHash(operation)) {
        throw new HistoryOtFileWithoutHashError(operation.getPathname())
      }
    }
    this.appendPending(operations)
    this.persist()
    this.scheduleFlush()
  }

  /**
   * Add operations to `pending`, composing each into the earlier operation on
   * the same file where the operations in between allow it.
   *
   * Typing makes one operation per keystroke, each of which would otherwise be
   * transformed, re-serialised into the backup and written to history on its
   * own. Looking past the last operation keeps a long offline buffer at one
   * operation per file rather than one per switch between documents.
   */
  private appendPending(operations: Operation[]) {
    this.pending ??= new LocalWork([])
    this.pending.stoppedAt = new Date()
    const pending = this.pending.operations
    for (const operation of operations) {
      const index = this.composableIndex(pending, operation)
      if (index === -1) {
        pending.push(operation)
      } else {
        pending[index] = pending[index].compose(operation)
      }
    }
  }

  /**
   * Where in `pending` an operation composes, or -1 if it has to be appended.
   *
   * Searches back while the operations passed commute with it. The first that
   * does not either composes with it or blocks it, as composing past it would
   * reorder the two. The result stays at that index, which is equivalent since
   * everything after it commutes.
   */
  private composableIndex(pending: Operation[], operation: Operation): number {
    for (let i = pending.length - 1; i >= 0; i--) {
      const candidate = pending[i]
      if (!commutes(candidate, operation)) {
        return candidate.canBeComposedWith(operation) ? i : -1
      }
    }
    return -1
  }

  /**
   * Send what has accumulated now, for work that cannot wait for the window: a
   * compile needs history up to date, and a file-tree action is a whole change
   * already.
   */
  flush() {
    if (this.stopped) return
    this.clearFlushTimer()
    this.promotePending()
  }

  private scheduleFlush() {
    if (this.flushTimer !== undefined) return
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = undefined
      this.flush()
    }, this.flushDelay)
  }

  private clearFlushTimer() {
    if (this.flushTimer !== undefined) {
      window.clearTimeout(this.flushTimer)
      this.flushTimer = undefined
    }
  }

  private send() {
    const outstanding = this.outstanding
    if (!outstanding || outstanding.held || this.stopped) return

    this.startInflightTimer()
    this.options
      .submit(
        {
          operations: outstanding.operations.map(toHashedOperation),
          timestamp: outstanding.timestamp.toISOString(),
        },
        outstanding.baseVersion
      )
      .then(
        result => this.onSubmitted(outstanding, result),
        error => {
          // Retired meanwhile, e.g. read back by a fetch while this attempt was
          // in flight.
          if (this.outstanding !== outstanding) return

          if (isRetryableSubmitError(error)) {
            // The inflight timer resends it; history dedupes it if this attempt
            // landed after all.
            debugConsole.warn('[historyOt] submit failed, will resend', error)
            outstanding.lastFailure = toSubmitFailure(error)
            this.persist()
            return
          }

          if (isRefusedSubmitError(error)) {
            this.refuse(error)
            return
          }

          this.fail(error)
        }
      )
  }

  /**
   * Stop for good, dropping the work held in memory: `cleared` also removes the
   * stored record, `kept` leaves it for the next load to offer again.
   */
  private stop(record: 'kept' | 'cleared') {
    this.clearInflightTimer()
    this.clearGapFillTimer()
    this.clearFlushTimer()
    this.outstanding = null
    this.pending = null
    this.queued.clear()
    if (record === 'cleared') {
      // Before stopping: a stopped client writes nothing.
      this.persist()
    } else {
      // Kept, not sent: leaving the page asks only until storage holds it.
      this.awaitingStorage = true
      this.lastWrite.then(() => {
        this.awaitingStorage = false
        this.reportSaveState(false)
      })
    }
    this.stopped = true
  }

  /**
   * Stop for good, keeping the stored record: the work is offered again on the
   * next load, until the user lets go of it.
   */
  private refuse(error: unknown) {
    if (this.stopped) return
    this.stop('kept')
    this.options.onServerAnswer()
    const reported = error instanceof Error ? error : new Error(String(error))
    debugConsole.error('[historyOt] change not allowed', reported)
    this.options.onRefused(reported)
  }

  /**
   * Stop for good and report why: the change will never be written, or the
   * snapshot no longer matches history, so every later transform would build
   * on a false premise.
   *
   * TODO: offer the outstanding and pending operations back before dropping
   * them. `ReloadEditorModal` offers no local content, but the open docs'
   * edits go through this client. Follow the per-doc `recoverAtBaseline`,
   * which raises `ide:unableToSyncOfflineChanges` (diff and download) before
   * removing the backup.
   */
  private fail(error: unknown) {
    if (this.stopped) return
    // The next load must not offer work already reported as lost.
    this.stop('cleared')
    const reported = error instanceof Error ? error : new Error(String(error))
    debugConsole.error('[historyOt] giving up', reported)
    this.options.onFatalError(reported)
  }

  private onSubmitted(outstanding: OutstandingChange, result: ApplyResult) {
    if (this.stopped) return
    if (this.outstanding !== outstanding) return // superseded
    try {
      this.applyResult(outstanding, result)
    } finally {
      this.persist()
    }
  }

  private applyResult(outstanding: OutstandingChange, result: ApplyResult) {
    this.options.onServerAnswer()
    if (result.status === 'applied') {
      this.clearInflightTimer()
      this.onOwnChange(result.latestVersion - 1)
      return
    }

    // It will never be written, so stop offering it.
    this.clearInflightTimer()
    outstanding.settledAtVersion = result.latestVersion

    if (
      result.status === 'dedupe' &&
      result.latestVersion === outstanding.baseVersion + 1
    ) {
      // Deduped right above our base: history holds our change and nothing
      // else we lack.
      this.version = result.latestVersion
      this.outstanding = null
      this.scheduleFlush()
      this.drainQueue()
      return
    }

    // Changes we have not applied remain, so keep the settled change to
    // transform against until we catch up.
    if (result.latestVersion > this.version) {
      this.startGapFillTimer(result.latestVersion)
    } else {
      this.dropIfSettled()
    }
  }

  /** Our own change landed at `baseVersion + 1`, as its own response reported. */
  onOwnChange(baseVersion: number) {
    if (this.stopped) return
    if (baseVersion > this.version) {
      // Others landed before ours and are not here yet (still on pub/sub, or
      // from another history-v1 process), so queue the ack behind them.
      this.queued.set(baseVersion, null)
      this.startGapFillTimer(baseVersion)
      return
    }
    if (baseVersion < this.version) return // already accounted for

    this.retireOutstanding()
    this.drainQueue()
    this.persist()
  }

  /**
   * Count our own acknowledged change and let the next one go.
   *
   * An ack carries no operations, so with nothing outstanding it is ignored:
   * advancing the version would skip a change the snapshot does not contain.
   * It should not happen, as the backup record keeps a change until its ack
   * has been counted.
   */
  private retireOutstanding() {
    if (!this.outstanding) {
      debugConsole.warn('[historyOt] ack with nothing outstanding, ignoring')
      return
    }
    this.version += 1
    this.clearInflightTimer()
    this.outstanding = null
    if (this.pending && this.pending === this.cutFrom) {
      // Uploads going out piece by piece are making progress, not stalling. Edits
      // added behind them keep their wait.
      if (addsFilesOnly(this.pending.operations)) {
        const { operations, stoppedAt } = this.pending
        this.pending = new LocalWork(operations, performance.now(), stoppedAt)
      }
      this.flush()
      return
    }
    this.scheduleFlush()
  }

  /** A change from another client, or our own read back by a fetch. */
  onRemoteChange(baseVersion: number, change: RawLoadedChange) {
    if (this.stopped) return
    if (baseVersion > this.version) {
      this.queued.set(baseVersion, change)
      this.startGapFillTimer(baseVersion)
      return
    }
    if (baseVersion < this.version) return // already applied

    this.applyIncoming(change)
    this.drainQueue()
    this.persist()
  }

  private applyIncoming(change: RawLoadedChange) {
    if (this.isOurs(change)) {
      // Our own change, read back by a fetch: the change stream leaves ours out, but
      // `fetchSince` answers with everything history holds, ours included. It is
      // already in the snapshot, so count the version and drop the outstanding copy
      // rather than applying it a second time.
      this.version += 1
      this.clearInflightTimer()
      this.ownChangeLanded()
      this.scheduleFlush()
      return
    }

    const incoming = Change.fromRaw(change)
    if (!incoming) {
      this.fail(new Error('history-ot change could not be deserialized'))
      return
    }
    // The live array, so transforming it rebases the change itself.
    const operations = incoming.getOperations()

    try {
      this.transformAgainst(operations)
      this.options.applyRemote(incoming)
    } catch (error) {
      // Our work cannot be rebased past this change, or the snapshot rejected
      // an operation history accepted. Either way we have diverged: a partial
      // transform leaves nothing to roll back to, and the callers (a socket
      // handler, the gap-fill drain) cannot act on a throw.
      this.fail(error)
      return
    }
    this.version += 1
    this.flushDelay = MULTI_USER_FLUSH_DELAY

    // The outstanding operations were just rebased past this change, so their
    // base moves too, or the server would rebase them a second time.
    if (this.outstanding) {
      this.outstanding.baseVersion = this.version
    }
  }

  /**
   * Rebase our own work past a concurrent change, and it past ours.
   *
   * `transformMultiple` rewrites both arrays in place, leaving `operations`
   * rebased past our work, which the snapshot already holds. Pending
   * operations emptied into no-ops (edits to a file the change renamed or
   * deleted) are dropped: they would keep the doc unsaved with nothing to
   * save, and block composing past them.
   */
  private transformAgainst(operations: Operation[]) {
    if (this.outstanding) {
      Operation.transformMultiple(this.outstanding.operations, operations)
    }
    if (this.pending) {
      Operation.transformMultiple(this.pending.operations, operations)
      this.pending.operations = this.pending.operations.filter(
        operation => !operation.isNoOp()
      )
      if (this.pending.operations.length === 0) this.pending = null
    }
  }

  private ownChangeLanded() {
    if (this.outstanding) {
      this.options.onOwnChangeLanded?.(this.outstanding.operations)
    }
    this.outstanding = null
  }

  /**
   * Whether an incoming change is the one we are waiting on, compared by
   * `editorChangeIdentity` so that we and history agree on what is the same
   * change.
   */
  private isOurs(change: RawLoadedChange): boolean {
    const outstanding = this.outstanding
    if (!outstanding) return false
    return isSameEditorChange(
      editorChangeIdentity(change),
      editorChangeIdentityOf({
        historyClientId: this.historyClientId,
        author: this.options.userId,
        timestamp: outstanding.timestamp,
      })
    )
  }

  /**
   * Drop an outstanding change the server will never write once we reach the
   * head it reported. Until then, changes not yet received still need
   * transforming against it, even with the reorder queue empty.
   */
  private dropIfSettled() {
    const outstanding = this.outstanding
    if (!outstanding || outstanding.settledAtVersion === null) return
    if (this.version < outstanding.settledAtVersion) return // still catching up

    this.outstanding = null
    this.scheduleFlush()
  }

  /**
   * Turn what has accumulated into the next change and send it. The timestamp
   * is set here, not in `send`, so every resend carries the same one.
   *
   * Held until storage names it, see `EditorSession.write`.
   */
  private promotePending() {
    // One change is in flight at a time; its acknowledgement schedules the next flush.
    if (this.outstanding || !this.pending) return
    const { operations, since, stoppedAt } = this.pending
    const length = nextChangeLength(operations)
    this.lastTimestamp = changeTimestamp(stoppedAt, this.lastTimestamp)
    const outstanding = new OutstandingChange(
      new LocalWork(operations.slice(0, length), since, stoppedAt),
      this.lastTimestamp,
      this.version
    )
    outstanding.held = true
    this.outstanding = outstanding
    this.pending =
      length < operations.length
        ? new LocalWork(operations.slice(length), since, stoppedAt)
        : null
    this.cutFrom = this.pending
    this.persist().then(() => {
      outstanding.held = false
      this.send()
    })
  }

  private drainQueue() {
    // `applyIncoming` can fail part way, which stops the client and empties
    // the queue.
    while (!this.stopped && this.queued.has(this.version)) {
      const change = this.queued.get(this.version)!
      this.queued.delete(this.version)
      if (change === null) {
        this.retireOutstanding()
      } else {
        this.applyIncoming(change)
      }
    }
    if (this.stopped) return
    // The version moves by one and the queue is read at each step, so an empty
    // queue means no gap is left.
    if (this.queued.size === 0) {
      this.clearGapFillTimer()
    }
    this.dropIfSettled()
  }

  private startInflightTimer() {
    this.clearInflightTimer()
    this.inflightTimer = window.setTimeout(() => {
      this.inflightTimer = undefined
      if (this.outstanding && this.outstanding.settledAtVersion === null) {
        this.send()
      }
    }, INFLIGHT_TIMEOUT)
  }

  private clearInflightTimer() {
    if (this.inflightTimer !== undefined) {
      window.clearTimeout(this.inflightTimer)
      this.inflightTimer = undefined
    }
  }

  private startGapFillTimer(latestVersion: number) {
    if (this.gapFillTimer !== undefined) return
    this.gapFillTimer = window.setTimeout(() => {
      this.gapFillTimer = undefined
      if (latestVersion <= this.version) return // it arrived after all
      this.fetchGap()
    }, GAP_FILL_TIMEOUT)
  }

  private clearGapFillTimer() {
    if (this.gapFillTimer !== undefined) {
      window.clearTimeout(this.gapFillTimer)
      this.gapFillTimer = undefined
    }
  }

  private fetchGap() {
    this.options.fetchSince(this.version).catch(error => {
      debugConsole.error('[historyOt] gap fill failed', error)
    })
  }

  /**
   * Reconnected: fetch whatever happened while we were away, then resend any
   * outstanding change under its original timestamp, so the server recognises
   * it if it landed before the connection dropped.
   */
  async onReconnect() {
    if (this.stopped) return
    this.clearGapFillTimer()
    this.queued.clear()
    await this.options.fetchSince(this.version)
    if (this.outstanding && this.outstanding.settledAtVersion === null) {
      this.send()
    }
    this.persist()
  }

  destroy() {
    // Stopped, not just quiet: an answer that arrives later is not this client's
    // to act on.
    this.stopped = true
    this.clearInflightTimer()
    this.clearGapFillTimer()
    this.clearFlushTimer()
  }
}
