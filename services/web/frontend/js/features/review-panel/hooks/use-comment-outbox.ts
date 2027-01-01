import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { deleteJSON, FetchError, postJSON } from '@/infrastructure/fetch-json'
import { debugConsole } from '@/utils/debugging'
import type {
  QueuedCommentMessage,
  QueuedRemoval,
} from '@/infrastructure/offline-mode'
import { useEditorSession } from '@/features/ide-react/context/editor-session-context'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'

const RETRY_DELAYS_MS = [1_000, 5_000, 30_000, 120_000, 300_000]

/** A request never answered would otherwise hold every thread's sends, and the lock. */
const REQUEST_TIMEOUT_MS = 60_000

const withDeadline = () => ({
  signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  swallowAbortError: false,
})

/** chat's MAX_MESSAGE_LENGTH: longer content is refused, with an error that is retried. */
const MAX_CONTENT_LENGTH = 10 * 1024

function checkLength(content: string) {
  if (content.length > MAX_CONTENT_LENGTH) {
    throw new Error('comment message too long')
  }
}

/** Chat refusing a message for good: its thread was deleted, or its id is another message's. */
const FINAL_STATUSES = [409, 410]
/** And an edit of one sent already: the message is gone. */
const FINAL_EDIT_STATUSES = [404]

function status(error: unknown) {
  return error instanceof FetchError ? error.response?.status : undefined
}

function refusedForGood(error: unknown, message: QueuedCommentMessage) {
  const code = status(error)
  if (code === undefined) return false
  return (
    FINAL_STATUSES.includes(code) ||
    (Boolean(message.sent) && FINAL_EDIT_STATUSES.includes(code))
  )
}

/** Oldest first, skipping refused messages and the threads a failure holds back. */
function nextToSend(
  messages: QueuedCommentMessage[],
  heldBack: Set<string>
): QueuedCommentMessage | undefined {
  return messages
    .filter(message => !message.refused && !heldBack.has(message.threadId))
    .sort((a, b) => a.createdAt - b.createdAt)[0]
}

export type CommentOutboxState = {
  /** Written, edited or deleted here and not yet in chat, oldest first. */
  queued: QueuedCommentMessage[]
  /** Refused for good, kept for the user to save the text of. */
  dropped: QueuedCommentMessage[]
  /** Whether the last attempt left messages it could not send. */
  sendFailed: boolean
}

export type CommentOutboxActions = {
  /** Rejects where the device refused it, which is then not written. */
  add: (message: Omit<QueuedCommentMessage, 'createdAt'>) => Promise<void>
  /** False where it cannot be edited here: deleted, or refused. */
  edit: (
    message: Pick<QueuedCommentMessage, 'id' | 'threadId' | 'content'>
  ) => Promise<boolean>
  /** False where it was refused, so is no longer shown in its thread. */
  remove: (message: Omit<QueuedRemoval, 'createdAt'>) => Promise<boolean>
  removeThread: (threadId: string) => Promise<void>
  dismissDropped: (shown: QueuedCommentMessage[]) => Promise<void>
  /** Whether the outbox contains the message, or cannot say. */
  mayContain: (id: string) => Promise<boolean>
}

/**
 * The comment messages written here that chat may not have, where offline mode keeps
 * them on the device: shown as written, and sent in order within each thread whenever
 * chat can be reached, on reconnect, and after a failure. Each carries an id minted
 * here, so chat stores it once however often it is sent. One tab at a time sends,
 * under a Web Lock, so a message missing from the outbox after its send was deleted
 * here meanwhile. Null where the session keeps nothing on the device, and messages
 * are sent as they are written.
 */
export function useCommentOutbox({
  enabled,
  projectId,
  onLanded,
}: {
  enabled: boolean
  projectId: string
  /** Chat has the message as queued, or has deleted it: before it leaves the queue. */
  onLanded: (message: QueuedCommentMessage) => void
}): { state: CommentOutboxState; actions: CommentOutboxActions } | null {
  const { outbox: storedOutbox } = useEditorSession()
  const outbox = enabled ? storedOutbox : null
  const { eventEmitter } = useIdeReactContext()

  const [stored, setStored] = useState<QueuedCommentMessage[]>([])
  const [sendFailed, setSendFailed] = useState(false)
  const draining = useRef(false)
  const drainAgain = useRef(false)
  const failures = useRef(0)
  const retry = useRef<number>()
  const unmounted = useRef(false)
  const landed = useRef(onLanded)
  landed.current = onLanded

  const refresh = useCallback(async () => {
    if (!outbox) return
    const messages = await outbox.list()
    if (!unmounted.current) {
      setStored([...messages].sort((a, b) => a.createdAt - b.createdAt))
    }
  }, [outbox])

  const sendOne = useCallback(
    async (message: QueuedCommentMessage) => {
      if (!outbox) return
      const thread = `/project/${projectId}/thread/${message.threadId}`
      const deleteInChat = async () => {
        try {
          await deleteJSON(
            message.ownMessage
              ? `${thread}/own-messages/${message.id}`
              : `${thread}/messages/${message.id}`,
            withDeadline()
          )
        } catch (error) {
          if (status(error) !== 404) throw error
        }
      }
      if (message.deleted) {
        await deleteInChat()
        landed.current(message)
        await outbox.forget(message.id)
        return
      }
      const sendEdit = () =>
        postJSON(`${thread}/messages/${message.id}/edit`, {
          body: { content: message.content },
          ...withDeadline(),
        })
      if (message.sent) {
        await sendEdit()
      } else {
        // Deleted by another tab since it was read, before anything was sent.
        if (!message.offered && !(await outbox.offer(message.id))) return
        // chat answers a resend with what it stored first, from before any edit made since.
        // Empty from a web deployed before it answered with it.
        const stored = await postJSON<{ content: string } | undefined>(
          `${thread}/messages`,
          {
            body: { content: message.content, id: message.id },
            ...withDeadline(),
          }
        )
        if (stored && stored.content !== message.content) await sendEdit()
      }
      landed.current(message)
      if ((await outbox.settle(message.id, message.content)) === 'gone') {
        await deleteInChat()
      }
    },
    [outbox, projectId]
  )

  const sendAll = useCallback(async () => {
    if (!outbox) return
    const heldBack = new Set<string>()
    let failed = false
    for (;;) {
      if (unmounted.current) return
      const message = nextToSend(await outbox.list(), heldBack)
      if (!message) break
      try {
        await sendOne(message)
      } catch (error) {
        debugConsole.error(error)
        if (refusedForGood(error, message)) {
          await outbox.refuse(message.id)
        } else {
          failed = true
          heldBack.add(message.threadId)
        }
      }
    }
    if (failed) throw new Error('some comment messages were not sent')
  }, [outbox, sendOne])

  const drain = useCallback(async () => {
    if (!outbox) return
    if (draining.current) {
      drainAgain.current = true
      return
    }
    draining.current = true
    window.clearTimeout(retry.current)
    try {
      do {
        drainAgain.current = false
        const locks = window.navigator.locks
        if (locks) {
          await locks.request(
            `offline-mode.comment-outbox.${projectId}`,
            { mode: 'exclusive' },
            sendAll
          )
        } else {
          await sendAll()
        }
      } while (drainAgain.current && !unmounted.current)
      failures.current = 0
      if (!unmounted.current) setSendFailed(false)
    } catch (error) {
      debugConsole.error(error)
      if (!unmounted.current) {
        setSendFailed(true)
        const delay =
          RETRY_DELAYS_MS[
            Math.min(failures.current++, RETRY_DELAYS_MS.length - 1)
          ]
        retry.current = window.setTimeout(drain, delay)
      }
    } finally {
      draining.current = false
      refresh().catch(debugConsole.error)
    }
  }, [outbox, projectId, refresh, sendAll])

  useEffect(() => {
    if (!outbox) return
    unmounted.current = false
    refresh().catch(debugConsole.error)
    drain()
    const handleProjectJoined = () => {
      failures.current = 0
      drain()
    }
    eventEmitter.on('project:joined', handleProjectJoined)
    return () => {
      unmounted.current = true
      window.clearTimeout(retry.current)
      eventEmitter.off('project:joined', handleProjectJoined)
    }
  }, [outbox, drain, refresh, eventEmitter])

  const actions = useMemo<CommentOutboxActions | null>(() => {
    if (!outbox) return null
    const changed = async <T>(change: Promise<T>) => {
      const result = await change
      // Stored already: a failure to read it back must not report it as not stored.
      await refresh().catch(debugConsole.error)
      drain()
      return result
    }
    return {
      add: async message => {
        checkLength(message.content)
        await changed(outbox.add({ ...message, createdAt: Date.now() }))
      },
      edit: async message => {
        checkLength(message.content)
        return await changed(outbox.edit({ ...message, createdAt: Date.now() }))
      },
      remove: message =>
        changed(outbox.remove({ ...message, createdAt: Date.now() })),
      removeThread: async threadId => {
        await changed(outbox.removeThread(threadId))
      },
      dismissDropped: async shown => {
        await changed(outbox.forgetRefused(shown.map(({ id }) => id)))
      },
      mayContain: async id => {
        try {
          return (await outbox.list()).some(message => message.id === id)
        } catch (error) {
          debugConsole.error(error)
          return true
        }
      },
    }
  }, [outbox, refresh, drain])

  const state = useMemo(
    () => ({
      queued: stored.filter(message => !message.refused),
      dropped: stored.filter(message => message.refused),
      sendFailed,
    }),
    [stored, sendFailed]
  )

  return useMemo(() => (actions ? { state, actions } : null), [actions, state])
}
