import type { Dispatch, SetStateAction } from 'react'
import { FetchError, getJSON } from '@/infrastructure/fetch-json'
import { debugConsole } from '@/utils/debugging'
import { captureException } from '@/infrastructure/error-reporter'
import type { ThreadCache } from '@/infrastructure/offline-mode'
import type { Threads } from '../context/threads-context'

export type ThreadsUpdate = (
  threads: Threads | undefined
) => Threads | undefined

/** Every 5 minutes after the last, for as long as chat fails. */
const RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 120_000, 300_000]
/** How long chat goes unanswered before the device copy is shown while it is asked. */
const SLOW_CHAT_MS = 10_000
/** How long the device is given to answer before the warning, though its copy is still shown if it answers later. */
const DEVICE_READ_MS = 3_000
/** How long chat goes unanswered, with nothing shown, before the warning. */
const UNANSWERED_MS = 30_000
/** Chat refusing the threads for good: anything else may answer on a retry. */
const FINAL_STATUSES = [401, 403, 404]

function refusedForGood(error: unknown) {
  const status =
    error instanceof FetchError ? error.response?.status : undefined
  return status !== undefined && FINAL_STATUSES.includes(status)
}

function replayedOnto(updates: ThreadsUpdate[], threads: Threads) {
  return updates.reduce<Threads | undefined>(
    (value, apply) => apply(value),
    threads
  )
}

async function waitAtMost(promise: Promise<void>, ms: number) {
  await Promise.race([
    promise,
    new Promise(resolve => window.setTimeout(resolve, ms)),
  ])
}

class Attempt {
  readonly request = new AbortController()
  /** The socket's updates while chat is asked, which its answer predates. */
  readonly sinceAsked: ThreadsUpdate[] = []
  deviceRead: Promise<void> | undefined
  private chatSettled = false
  private readonly timers: number[] = []

  record(update: ThreadsUpdate) {
    if (!this.chatSettled) {
      this.sinceAsked.push(update)
    }
  }

  settleChat() {
    this.chatSettled = true
  }

  after(ms: number, callback: () => void) {
    this.timers.push(window.setTimeout(callback, Math.max(0, ms)))
  }

  end() {
    this.request.abort()
    for (const timer of this.timers) {
      window.clearTimeout(timer)
    }
  }
}

/**
 * Loads the threads where offline mode keeps a copy of them on the device: from chat,
 * showing that copy until chat answers where it fails or is slow, and from chat again
 * on every rejoin. The socket's updates go through `update`, so that those landing
 * while a load is in flight are replayed onto what it loads, which was read before
 * them.
 */
export class ThreadsLoader {
  private attempt: Attempt | undefined
  private failures = 0
  private shown = false
  private showingChatsAnswer = false
  /** The socket's updates while nothing is shown, which the device copy predates. */
  private sinceNothingShown: ThreadsUpdate[] = []
  /** A rejoin asks chat again, but does not put off showing the device copy. */
  private unansweredSince: number | undefined

  constructor(
    private readonly projectId: string,
    private readonly cache: ThreadCache,
    private readonly setThreads: Dispatch<SetStateAction<Threads | undefined>>,
    private readonly setLoadFailed: (failed: boolean) => void
  ) {}

  /**
   * Only chat's answer, as the socket has updated it since, is to be kept on the
   * device: a copy built on anything else may be older than one another tab has kept
   * meanwhile.
   */
  get showsChatsAnswer() {
    return this.showingChatsAnswer
  }

  update(update: ThreadsUpdate) {
    this.attempt?.record(update)
    if (!this.shown) {
      this.sinceNothingShown.push(update)
    }
    this.setThreads(update)
  }

  load() {
    this.failures = 0
    this.ask()
  }

  /** Leaves whatever is in flight to settle unheard. */
  stop() {
    this.attempt?.end()
    this.attempt = undefined
  }

  private ask() {
    this.stop()
    const attempt = new Attempt()
    this.attempt = attempt
    this.showingChatsAnswer = false
    if (!this.shown) {
      this.scheduleDeviceCopy(attempt)
    }
    void this.fetchFromChat(attempt)
  }

  private scheduleDeviceCopy(attempt: Attempt) {
    if (this.unansweredSince === undefined) {
      this.unansweredSince = performance.now()
    }
    const waited = performance.now() - this.unansweredSince
    attempt.after(SLOW_CHAT_MS - waited, () => {
      void this.showDeviceCopy(attempt)
    })
    attempt.after(UNANSWERED_MS - waited, () => {
      void this.warnUnlessShown(attempt)
    })
  }

  private async fetchFromChat(attempt: Attempt) {
    let threads: Threads
    try {
      threads = await getJSON(`/project/${this.projectId}/threads`, {
        signal: attempt.request.signal,
        swallowAbortError: false,
      })
    } catch (error) {
      if (this.isCurrent(attempt)) {
        await this.chatFailed(attempt, error)
      }
      return
    }
    if (this.isCurrent(attempt)) {
      this.showChatsAnswer(attempt, threads)
    }
  }

  private showChatsAnswer(attempt: Attempt, threads: Threads) {
    attempt.settleChat()
    this.showingChatsAnswer = true
    this.markShown()
    this.setThreads(replayedOnto(attempt.sinceAsked, threads))
  }

  private async chatFailed(attempt: Attempt, error: unknown) {
    attempt.settleChat()
    debugConsole.error(error)
    // Once per run of failures: offline, every retry fails.
    if (this.failures === 0) {
      captureException(error as Error)
    }
    if (!refusedForGood(error)) {
      attempt.after(this.retryDelay(), () => this.ask())
    }
    this.failures++
    await this.warnUnlessShown(attempt)
  }

  private retryDelay() {
    const step = Math.min(this.failures, RETRY_DELAYS_MS.length - 1)
    return RETRY_DELAYS_MS[step]
  }

  private async warnUnlessShown(attempt: Attempt) {
    await this.showDeviceCopy(attempt)
    if (this.isCurrent(attempt) && !this.shown) {
      this.setLoadFailed(true)
    }
  }

  /** Shown whenever it answers; the wait only decides when to warn. */
  private showDeviceCopy(attempt: Attempt) {
    if (!attempt.deviceRead) {
      attempt.deviceRead = waitAtMost(
        this.readDeviceCopy(attempt),
        DEVICE_READ_MS
      )
    }
    return attempt.deviceRead
  }

  private async readDeviceCopy(attempt: Attempt) {
    // Once anything is shown, the socket has kept it up to date, which a copy on the
    // device may not be.
    if (this.shown) {
      return
    }
    let stored: Threads | undefined
    try {
      stored = await this.cache.read()
    } catch (error) {
      debugConsole.error(error)
      return
    }
    if (stored && this.isCurrent(attempt) && !this.shown) {
      const sinceNothingShown = this.sinceNothingShown
      this.markShown()
      this.setThreads(replayedOnto(sinceNothingShown, stored))
    }
  }

  private markShown() {
    this.shown = true
    this.sinceNothingShown = []
    this.unansweredSince = undefined
    this.setLoadFailed(false)
  }

  private isCurrent(attempt: Attempt) {
    return this.attempt === attempt
  }
}
