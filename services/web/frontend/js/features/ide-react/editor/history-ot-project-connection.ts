import { Change, Operation, nextChangeLength } from '@overleaf/editor-core'
import OError from '@overleaf/o-error'
import type {
  RawLoadedChange,
  RawLoadedOperation,
} from '@overleaf/editor-core/lib/types'
import { Socket } from '@/features/ide-react/connection/types/socket'
import { FetchError, postJSON } from '@/infrastructure/fetch-json'
import {
  type AbandonedWork,
  type BlobCache,
  type EditorSession,
} from '@/infrastructure/offline-mode'
import { fetchRawChangesSince } from '@/infrastructure/project-snapshot'
import { debugConsole } from '@/utils/debugging'
import getMeta from '@/utils/meta'
import {
  ApplyResult,
  HistoryOtProjectClient,
  SubmittedChange,
  toHashedOperation,
  toSubmitFailure,
} from './history-ot-project-client'
import {
  changeTimestamp,
  type HistoryOtBackupOutstanding,
} from './history-ot-backup'

/**
 * Wiring a project-level history-OT client to the socket.
 *
 * `historyOtUpdateApplied` carries only other editors' changes: real-time
 * leaves out the submitter, which learns where its own change landed from the
 * submit response.
 */

export type AppliedMessage = {
  baseVersion: number
  change: RawLoadedChange
}

/**
 * Hand one `historyOtUpdateApplied` to the client, live or buffered from
 * before it existed. Delivering one twice is harmless: the client ignores
 * versions it has passed.
 */
export function deliverApplied(
  client: HistoryOtProjectClient,
  message: AppliedMessage
) {
  client.onRemoteChange(message.baseVersion, message.change)
}

export type HistoryOtProjectConnectionOptions = {
  socket: Socket
  projectId: string
  editorSession: EditorSession
  /** The version of the snapshot the editor started from. */
  version: number
  /** The signed-in user, or null when anonymous. */
  userId: string | null
  /** See `lastTimestamp` on the client. */
  lastTimestamp?: Date
  applyRemote: (change: Change) => void
  fetchSince: (since: number) => Promise<void>
  /** See `onFatalError` on the client: wire this to the out-of-sync modal. */
  onFatalError: (error: Error) => void
  /** See `onRefused` on the client: wire this to the unable-to-sync modal. */
  onRefused: (error: Error) => void
  /** See `onSaveStateChange` on the client: wire this to the open docs. */
  onSaveStateChange: (hasUnsavedChanges: boolean) => void
  /** See `onServerAnswer` on the client: wire this to the open docs. */
  onServerAnswer: () => void
}

export class HistoryOtSubmitError extends OError {
  /** The code real-time reports on the rpc callback. */
  code?: string
  /** The HTTP status, for a change sent over HTTP. */
  status?: number

  constructor(serialized: {
    message?: string
    code?: string
    status?: number
  }) {
    super(serialized?.message || 'failed to submit change', {
      code: serialized?.code,
      status: serialized?.status,
    })
    this.code = serialized?.code
    this.status = serialized?.status
  }
}

/**
 * Turn the rpc into a promise. real-time reports failures as a serialized
 * `{message, code}`, and the `code` is what tells a retryable failure from a
 * fatal one.
 */
export function createSubmit(socket: Socket) {
  return function submit(
    change: SubmittedChange,
    baseVersion: number
  ): Promise<ApplyResult> {
    return new Promise((resolve, reject) => {
      socket.emit(
        'applyHistoryOt',
        change,
        baseVersion,
        (error: any, result: ApplyResult) => {
          if (error) {
            reject(new HistoryOtSubmitError(error))
          } else {
            resolve(result)
          }
        }
      )
    })
  }
}

/** The rpc over HTTP, for submitting under another editor's id; failures get real-time's codes so the client retries or gives up alike. */
export function createHttpSubmit(projectId: string, historyClientId: string) {
  return async function submit(
    change: SubmittedChange,
    baseVersion: number
  ): Promise<ApplyResult> {
    try {
      return await postJSON(`/project/${projectId}/changes/apply`, {
        body: { baseVersion, historyClientId, change },
      })
    } catch (error) {
      const status = error instanceof FetchError ? error.response?.status : null
      throw new HistoryOtSubmitError({
        message: error instanceof Error ? error.message : String(error),
        // History rejecting the change itself; anything else, such as the 403 of a signed-out session or a stale CSRF token, a 400 from a bug in our own validation or a 409 from other editors keeping history busy, leaves the work stored to be offered again.
        code: status === 422 ? 'Refused' : 'HistoryUnavailable',
        ...(status != null && { status }),
      })
    }
  }
}

type Submit = (
  change: SubmittedChange,
  baseVersion: number
) => Promise<ApplyResult>

const FINAL_UPLOAD_REFUSALS = new Set([
  'hash_mismatch',
  'file_too_large',
  'change_refused',
])

function unavailable(error: unknown, status?: number) {
  return new HistoryOtSubmitError({
    message: error instanceof Error ? error.message : String(error),
    code: 'HistoryUnavailable',
    ...(status != null && { status }),
  })
}

function namedHashes(operations: SubmittedChange['operations']): string[] {
  const hashes = new Set<string>()
  for (const operation of operations) {
    if (!('file' in operation)) continue
    hashes.add(operation.file.hash)
    if (operation.file.rangesHash) hashes.add(operation.file.rangesHash)
  }
  return [...hashes]
}

async function postUpload(
  projectId: string,
  historyClientId: string,
  change: SubmittedChange,
  baseVersion: number,
  contents: { hash: string; bytes: Uint8Array }[],
  signal: AbortSignal
): Promise<ApplyResult> {
  const body = new FormData()
  body.append(
    'change',
    JSON.stringify({ baseVersion, historyClientId, change })
  )
  for (const { hash, bytes } of contents) {
    body.append('blob', new Blob([bytes as Uint8Array<ArrayBuffer>]), hash)
  }
  let response: Response
  try {
    response = await fetch(`/project/${projectId}/changes/upload`, {
      method: 'POST',
      body,
      headers: { 'X-Csrf-Token': getMeta('ol-csrfToken') },
      signal,
    })
  } catch (error) {
    throw unavailable(error)
  }
  const answer = await response.json().catch(() => undefined)
  if (response.ok) {
    if (typeof answer?.latestVersion !== 'number') {
      throw unavailable('the upload route answered no version', response.status)
    }
    return answer
  }
  const refused =
    response.status === 422 && FINAL_UPLOAD_REFUSALS.has(answer?.error)
  throw new HistoryOtSubmitError({
    message: answer?.error ?? `upload failed with ${response.status}`,
    code: refused ? 'Refused' : 'HistoryUnavailable',
    status: response.status,
  })
}

const MIN_UPLOAD_TIMEOUT = 5 * 60_000 // 5 minutes
const SLOWEST_UPLOAD_BYTES_PER_MS = 32 // 256 kbit/s

function uploadTimeout(contents: { bytes: Uint8Array }[]) {
  const bytes = contents.reduce((sum, { bytes }) => sum + bytes.byteLength, 0)
  return Math.max(MIN_UPLOAD_TIMEOUT, bytes / SLOWEST_UPLOAD_BYTES_PER_MS)
}

export type HeldContentSubmit = {
  submit: Submit
  /** Content history has taken since last asked, for the next record write to let go of. */
  takeUploaded(): string[]
  /** Content a change history already holds names, for the next record write to let go of. */
  landed(operations: Operation[]): void
  /** Time upload requests have spent on their way since `since`, which is not waiting. Nothing before `oldest` is asked about again. */
  uploadTimeSince(since: number, oldest: number): number
}

export function withHeldContent(
  submit: Submit,
  {
    projectId,
    historyClientId,
    blobs,
  }: {
    projectId: string
    historyClientId: string
    blobs: BlobCache
  }
): HeldContentSubmit {
  const uploaded = new Set<string>()
  let requests: { start: number; end: number | null }[] = []

  async function readHeld(change: SubmittedChange) {
    const contents: { hash: string; bytes: Uint8Array }[] = []
    try {
      for (const hash of namedHashes(change.operations)) {
        const bytes = await blobs.readHeld(hash)
        if (bytes) contents.push({ hash, bytes })
      }
    } catch (error) {
      throw unavailable(error)
    }
    return contents
  }

  async function upload(
    change: SubmittedChange,
    baseVersion: number,
    contents: { hash: string; bytes: Uint8Array }[]
  ): Promise<ApplyResult> {
    const request = { start: performance.now(), end: null as number | null }
    requests.push(request)
    try {
      const result = await postUpload(
        projectId,
        historyClientId,
        change,
        baseVersion,
        contents,
        AbortSignal.timeout(uploadTimeout(contents))
      )
      for (const { hash, bytes } of contents) {
        // Cached from memory, so letting go of the held copy reads nothing.
        if (bytes.byteLength <= blobs.largestKept()) {
          blobs.keep(hash, bytes.slice().buffer).catch(debugConsole.error)
        }
        uploaded.add(hash)
      }
      return result
    } finally {
      request.end = performance.now()
    }
  }

  // A resend joins the request still running under its timestamp, not its base, which
  // other editors' changes move. Each attempt reads the content afresh, so a read that
  // never answers holds up only its own attempt.
  const running = new Map<string, Promise<ApplyResult>>()

  return {
    async submit(change, baseVersion) {
      const attempt = change.timestamp
      const inFlight = running.get(attempt)
      if (inFlight) return await inFlight
      const contents = await readHeld(change)
      if (contents.length === 0) return await submit(change, baseVersion)
      const joined = running.get(attempt)
      if (joined) return await joined
      const started = upload(change, baseVersion, contents)
      running.set(attempt, started)
      started
        .finally(() => {
          if (running.get(attempt) === started) running.delete(attempt)
        })
        .catch(() => {})
      return await started
    },
    landed(operations) {
      for (const hash of namedHashes(operations.map(toHashedOperation))) {
        uploaded.add(hash)
      }
    },
    takeUploaded() {
      const hashes = [...uploaded]
      uploaded.clear()
      return hashes
    },
    uploadTimeSince(since, oldest) {
      requests = requests.filter(({ end }) => end === null || end > oldest)
      const now = performance.now()
      return requests.reduce(
        (total, { start, end }) =>
          total + Math.max(0, (end ?? now) - Math.max(start, since)),
        0
      )
    },
  }
}

export type AbandonedWorkConnectionOptions = {
  socket: Socket
  projectId: string
  blobs: BlobCache
  userId: string | null
  work: AbandonedWork
  /** Once history holds all of it, or has refused it. */
  onDone: () => void
}

/**
 * Send what a closed editor left under its id, so history recognises a resend. The work reaches this tab's snapshot on the change stream like any other editor's, so this client only follows the stream to rebase it.
 */
export async function connectAbandonedWorkClient({
  socket,
  projectId,
  blobs,
  userId,
  work,
  onDone,
}: AbandonedWorkConnectionOptions) {
  const held = withHeldContent(
    createHttpSubmit(projectId, work.historyClientId),
    { projectId, historyClientId: work.historyClientId, blobs }
  )
  const single = singleChange(work)
  if (single) return sendSingleChange(held, work, single, onDone)

  let client: HistoryOtProjectClient | null = null
  const buffered: AppliedMessage[] = []
  const onApplied = (message: AppliedMessage) => {
    if (client) deliverApplied(client, message)
    else buffered.push(message)
  }
  socket.on('historyOtUpdateApplied', onApplied)

  let finished = false
  const finish = () => {
    if (finished) return
    finished = true
    socket.removeListener('historyOtUpdateApplied', onApplied)
    client?.destroy()
    work.release()
    onDone()
  }
  // Another editor's work being refused leaves this tab in sync with history.
  const giveUp = (error: unknown) => {
    // FIXME: surface this in the UI: the work never reached history, and nobody is told.
    debugConsole.error('[historyOt] abandoned work not sent', error)
    finish()
  }

  // history-v1 would rebase the pending operations past the outstanding change they build on, so `restoreFrom` rebases them past everything else instead.
  let intervening: RawLoadedChange[]
  try {
    intervening = await fetchRawChangesSince(projectId, work.record.baseVersion)
  } catch (error) {
    socket.removeListener('historyOtUpdateApplied', onApplied)
    throw error
  }

  const attached = new HistoryOtProjectClient(
    work.record.baseVersion + intervening.length,
    {
      userId,
      historyClientId: work.historyClientId,
      lastTimestamp: work.lastTimestamp
        ? new Date(work.lastTimestamp)
        : undefined,
      submit: held.submit,
      applyRemote: () => {},
      fetchSince: async (since: number) => {
        const changes = await fetchRawChangesSince(projectId, since)
        changes.forEach((change, i) => {
          attached.onRemoteChange(since + i, change)
        })
      },
      onFatalError: giveUp,
      onRefused: giveUp,
      onOwnChangeLanded: held.landed,
      onSaveStateChange: hasUnsavedChanges => {
        if (!hasUnsavedChanges) finish()
      },
      onServerAnswer: () => {},
      persist: (record, lastTimestamp) =>
        work.persist(record, lastTimestamp, held.takeUploaded()),
    }
  )
  client = attached

  try {
    attached.restoreFrom(work.record, intervening)
  } catch (error) {
    giveUp(error)
    return { detach() {} }
  }
  for (const message of buffered.splice(0)) deliverApplied(attached, message)
  // Already in history in full, so no save state change will report it.
  if (!attached.hasUnsavedChanges()) finish()

  return { detach: finish }
}

function sendsAsOne(operations: RawLoadedOperation[]): boolean {
  try {
    return (
      nextChangeLength(operations.map(raw => Operation.fromRaw(raw))) ===
      operations.length
    )
  } catch {
    return false
  }
}

const SINGLE_CHANGE_RETRY_MIN = 1_000
const SINGLE_CHANGE_RETRY_MAX = 30_000

/** The whole record as one change, which history-v1 rebases by itself; work never offered becomes one stamped as the client would stamp it. */
function singleChange({
  record,
  lastTimestamp,
}: AbandonedWork): HistoryOtBackupOutstanding | null {
  if (!record.pending) return record.outstanding
  if (!record.outstanding && sendsAsOne(record.pending.operations)) {
    const timestamp = changeTimestamp(
      new Date(record.pending.stoppedAt),
      lastTimestamp ? new Date(lastTimestamp) : undefined
    )
    return { ...record.pending, timestamp: timestamp.toISOString() }
  }
  return null
}

async function sendSingleChange(
  held: HeldContentSubmit,
  work: AbandonedWork,
  single: HistoryOtBackupOutstanding,
  onDone: () => void
) {
  let stopped = false
  let timer: number | undefined

  const finish = () => {
    if (stopped) return
    stopped = true
    onDone()
  }
  let outstanding = single
  const store = (stored: HistoryOtBackupOutstanding | null) =>
    work.persist(
      stored && {
        baseVersion: work.record.baseVersion,
        outstanding: stored,
        pending: null,
      },
      outstanding.timestamp,
      held.takeUploaded()
    )
  const giveUp = (error: unknown) => {
    debugConsole.error('[historyOt] abandoned work refused', error)
    store(null)
    finish()
  }
  // Pending work is stamped here, so the record has to name it as outstanding before it
  // is sent. An outstanding change is stored as it was offered, and is sent as it is.
  if (!work.record.outstanding) {
    store(outstanding)
    await work.flush()
  }

  let change: SubmittedChange
  try {
    change = {
      operations: outstanding.operations.map(raw =>
        toHashedOperation(Operation.fromRaw(raw))
      ),
      timestamp: outstanding.timestamp,
    }
  } catch (error) {
    giveUp(error)
    return { detach() {} }
  }

  let retryDelay = SINGLE_CHANGE_RETRY_MIN
  const attempt = () => {
    held.submit(change, work.record.baseVersion).then(
      () => {
        if (stopped) return
        store(null)
        finish()
      },
      error => {
        if (stopped) return
        if (error instanceof HistoryOtSubmitError && error.code === 'Refused') {
          giveUp(error)
          return
        }
        debugConsole.warn(
          '[historyOt] abandoned work not sent, will resend',
          error
        )
        outstanding = { ...outstanding, lastFailure: toSubmitFailure(error) }
        store(outstanding)
        timer = window.setTimeout(attempt, retryDelay)
        retryDelay = Math.min(retryDelay * 2, SINGLE_CHANGE_RETRY_MAX)
      }
    )
  }
  attempt()

  return {
    /** Let go without finishing, leaving the rest stored for the next tab. */
    detach() {
      if (stopped) return
      stopped = true
      window.clearTimeout(timer)
      work.release()
    },
  }
}

export function connectHistoryOtProjectClient({
  socket,
  projectId,
  editorSession,
  version,
  userId,
  lastTimestamp,
  applyRemote,
  fetchSince,
  onFatalError,
  onRefused,
  onSaveStateChange,
  onServerAnswer,
}: HistoryOtProjectConnectionOptions) {
  const held = withHeldContent(createSubmit(socket), {
    projectId,
    historyClientId: editorSession.historyClientId,
    blobs: editorSession.blobs,
  })

  const client = new HistoryOtProjectClient(version, {
    userId,
    historyClientId: editorSession.historyClientId,
    lastTimestamp,
    submit: held.submit,
    applyRemote,
    fetchSince,
    onFatalError,
    onRefused,
    onSaveStateChange,
    onServerAnswer,
    uploadTimeSince: held.uploadTimeSince,
    onOwnChangeLanded: held.landed,
    persist: (record, lastTimestamp) =>
      editorSession.write(record, lastTimestamp, held.takeUploaded()),
  })

  function onApplied(message: AppliedMessage) {
    deliverApplied(client, message)
  }

  socket.on('historyOtUpdateApplied', onApplied)

  return {
    client,
    detach() {
      socket.removeListener('historyOtUpdateApplied', onApplied)
      client.destroy()
    },
  }
}
