import {
  createContext,
  FC,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import {
  CommentId,
  ReviewPanelCommentThreadMessage,
  ThreadId,
} from '../../../../../types/review-panel/review-panel'
import { ReviewPanelCommentThread } from '../../../../../types/review-panel/comment-thread'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { UserId } from '../../../../../types/user'
import { deleteJSON, getJSON, postJSON } from '@/infrastructure/fetch-json'
import RangesTracker from '@overleaf/ranges-tracker'
import { CommentOperation } from '../../../../../types/change'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { usePermissionsContext } from '@/features/ide-react/context/permissions-context'
import { useEditorContext } from '@/shared/context/editor-context'
import { debugConsole } from '@/utils/debugging'
import { captureException } from '@/infrastructure/error-reporter'
import {
  AddCommentOperation,
  DeleteCommentOperation,
  Operation,
  SetCommentStateOperation,
} from '@overleaf/editor-core'
import Range from '@overleaf/editor-core/lib/range'
import { useSnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { trackedDeletesFromState } from '@/features/source-editor/utils/tracked-deletes'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { rangesUpdatedEffect } from '@/features/source-editor/extensions/history-ot'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'
import { useReviewPanelViewContext } from './review-panel-view-context'
import { countMentionedUsers } from '@/shared/utils/parse-mentions'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import { ThreadsStatus, useKeptThreads } from '../hooks/use-kept-threads'
import { useCommentOutbox } from '../hooks/use-comment-outbox'
import type { QueuedCommentMessage } from '@/infrastructure/offline-mode'
import { useUserContext } from '@/shared/context/user-context'
import ReviewPanelThreadsStatus from '../components/review-panel-threads-status'

export type Threads = Record<ThreadId, ReviewPanelCommentThread>

type ThreadMessagePayload = ReviewPanelCommentThreadMessage & {
  timestamp: number | string | Date
  edited_at?: number | string | Date
}

function parseThreadMessage(
  message: ThreadMessagePayload
): ReviewPanelCommentThreadMessage {
  return {
    ...message,
    timestamp: new Date(message.timestamp),
    ...(message.edited_at != null
      ? { edited_at: new Date(message.edited_at) }
      : {}),
  }
}

function applyMessageEdit(
  threads: Threads | undefined,
  threadId: ThreadId,
  commentId: CommentId,
  content: string
): Threads | undefined {
  if (!threads) {
    return threads
  }

  const thread = threads[threadId] ?? { messages: [] }

  return {
    ...threads,
    [threadId]: {
      ...thread,
      messages: thread.messages.map(message =>
        message.id === commentId
          ? { ...message, content, edited_at: new Date() }
          : message
      ),
    },
  }
}

export const ThreadsContext = createContext<Threads | undefined>(undefined)

type ThreadsStatusValue = ThreadsStatus & {
  /** Comment messages chat refused for good, for the user to save the text of. */
  dropped: QueuedCommentMessage[]
  dismissDropped: (shown: QueuedCommentMessage[]) => void
  /** Whether comment messages written here are waiting on a send that failed. */
  sendFailed: boolean
}

const ThreadsStatusContext = createContext<ThreadsStatusValue>({
  loadFailed: false,
  keepFailed: false,
  dropped: [],
  dismissDropped: () => {},
  sendFailed: false,
})

/** The threads with the messages written here that chat does not have yet. */
function withQueued(
  threads: Threads | undefined,
  queued: QueuedCommentMessage[],
  user: { id: string; email: string; first_name?: string; last_name?: string }
): Threads | undefined {
  if (!threads || !queued.length) return threads
  const shown: Threads = { ...threads }
  for (const message of queued) {
    const threadId = message.threadId as ThreadId
    const thread = shown[threadId] ?? { messages: [] }
    const existing = thread.messages.findIndex(({ id }) => id === message.id)
    if (message.fromChat && existing === -1) continue
    if (message.deleted) {
      shown[threadId] = {
        ...thread,
        messages: thread.messages.filter(({ id }) => id !== message.id),
      }
      continue
    }
    const queuedMessage = {
      id: message.id as CommentId,
      content: message.content,
      timestamp: new Date(message.createdAt),
      user_id: user.id as UserId,
      user: user as any,
    }
    shown[threadId] = {
      ...thread,
      messages:
        existing === -1
          ? [...thread.messages, queuedMessage]
          : thread.messages.map((m, i) =>
              i === existing ? { ...m, content: message.content } : m
            ),
    }
  }
  return shown
}

type ThreadsActions = {
  addComment: (pos: number, text: string, content: string) => Promise<void>
  resolveThread: (threadId: ThreadId, docId: string) => Promise<void>
  reopenThread: (threadId: ThreadId, docId: string) => Promise<void>
  deleteThread: (threadId: ThreadId, docId: string) => Promise<void>
  addMessage: (threadId: ThreadId, content: string) => Promise<void>
  editMessage: (
    threadId: ThreadId,
    commentId: CommentId,
    content: string
  ) => Promise<void>
  deleteMessage: (threadId: ThreadId, commentId: CommentId) => Promise<void>
  deleteOwnMessage: (threadId: ThreadId, commentId: CommentId) => Promise<void>
}

const ThreadsActionsContext = createContext<ThreadsActions | undefined>(
  undefined
)

export const ThreadsProvider: FC<React.PropsWithChildren> = ({ children }) => {
  const { projectId } = useProjectContext()
  const { currentDocument } = useEditorOpenDocContext()
  const { isRestrictedTokenMember } = useEditorContext()
  const view = useCodeMirrorViewContext()
  const { sendEvent } = useEditorAnalytics()
  const reviewPanelView = useReviewPanelViewContext()
  const permissions = usePermissionsContext()
  const { applyHistoryOtChange } = useSnapshotContext()
  const { id: userId } = useUserContext()

  // const [error, setError] = useState<Error>()
  const [data, setData] = useState<Threads>()

  const isHistoryOT = currentDocument?.isHistoryOT()

  const keepsThreads = fileTreeIsInHistory()

  // load the initial threads data
  useEffect(() => {
    if (isRestrictedTokenMember || keepsThreads) {
      return
    }

    const abortController = new AbortController()

    getJSON(`/project/${projectId}/threads`, {
      signal: abortController.signal,
    })
      .then(data => {
        const parsed: Threads = {}
        for (const [threadId, thread] of Object.entries(data as Threads)) {
          parsed[threadId as ThreadId] = {
            ...thread,
            messages: thread.messages.map(parseThreadMessage),
          }
        }
        setData(parsed)
      })
      .catch(error => {
        debugConsole.error(error)
        captureException(error)
        // setError(error)
      })
  }, [projectId, isRestrictedTokenMember, keepsThreads])

  const kept = useKeptThreads({
    enabled: keepsThreads && !isRestrictedTokenMember,
    projectId,
    data,
    setData,
  })
  const updateData = keepsThreads ? kept.update : setData

  const user = useUserContext()
  // As its announcement would, which need not reach this tab: the socket may be
  // down while chat can be reached, and a resend is not announced again.
  const onLanded = useCallback(
    (message: QueuedCommentMessage) => {
      updateData(value => {
        if (!value) return value
        const threadId = message.threadId as ThreadId
        const thread = value[threadId] ?? { messages: [] }
        const others = thread.messages.filter(({ id }) => id !== message.id)
        if (message.deleted) {
          return { ...value, [threadId]: { ...thread, messages: others } }
        }
        const existing = thread.messages.find(({ id }) => id === message.id)
        // Shown only once loaded, as with `withQueued`.
        if (!existing && message.fromChat) return value
        return {
          ...value,
          [threadId]: {
            ...thread,
            messages: existing
              ? thread.messages.map(m =>
                  m === existing ? { ...m, content: message.content } : m
                )
              : [
                  ...others,
                  {
                    id: message.id as CommentId,
                    content: message.content,
                    timestamp: new Date(message.createdAt),
                    user_id: user.id as UserId,
                    user: user as any,
                  },
                ],
          },
        }
      })
    },
    [updateData, user]
  )
  const outbox = useCommentOutbox({
    enabled: keepsThreads && !isRestrictedTokenMember,
    projectId,
    onLanded,
  })
  const shownThreads = useMemo(
    () => (outbox ? withQueued(data, outbox.state.queued, user as any) : data),
    [data, outbox, user]
  )
  const outboxActions = outbox?.actions
  const status = useMemo(
    () => ({
      ...kept.status,
      dropped: outbox?.state.dropped ?? [],
      sendFailed: outbox?.state.sendFailed ?? false,
      dismissDropped: (shown: QueuedCommentMessage[]) => {
        outboxActions?.dismissDropped(shown).catch(debugConsole.error)
      },
    }),
    [kept.status, outbox?.state, outboxActions]
  )

  const { socket } = useConnectionContext()

  useSocketListener(
    socket,
    'new-comment',
    useCallback(
      (
        threadId: ThreadId,
        comment: ReviewPanelCommentThreadMessage & { timestamp: number }
      ) => {
        updateData(value => {
          if (value) {
            const { submitting: _submitting, ...thread } = value[threadId] ?? {
              messages: [],
            }

            // A refetch on rejoin may already hold it.
            if (
              keepsThreads &&
              thread.messages.some(message => message.id === comment.id)
            ) {
              return value
            }

            return {
              ...value,
              [threadId]: {
                ...thread,
                messages: [
                  ...thread.messages,
                  parseThreadMessage({
                    ...comment,
                    user: comment.user, // TODO
                  }),
                ],
              },
            }
          }
        })
      },
      [keepsThreads, updateData]
    )
  )

  useSocketListener(
    socket,
    'edit-message',
    useCallback(
      (threadId: ThreadId, commentId: CommentId, content: string) => {
        updateData(value =>
          applyMessageEdit(value, threadId, commentId, content)
        )
      },
      [updateData]
    )
  )

  useSocketListener(
    socket,
    'delete-message',
    useCallback(
      (threadId: ThreadId, commentId: CommentId) => {
        updateData(value => {
          if (value) {
            const thread = value[threadId] ?? { messages: [] }

            return {
              ...value,
              [threadId]: {
                ...thread,
                messages: thread.messages.filter(
                  message => message.id !== commentId
                ),
              },
            }
          }
        })
      },
      [updateData]
    )
  )

  useSocketListener(
    socket,
    'resolve-thread',
    useCallback(
      (
        threadId: ThreadId,
        user: { email: string; first_name: string; id: UserId }
      ) => {
        // Stamped as the event arrives: the update may be replayed onto a load later.
        const resolvedAt = new Date().toISOString()
        updateData(value => {
          if (value) {
            const thread = value[threadId] ?? { messages: [] }

            return {
              ...value,
              [threadId]: {
                ...thread,
                resolved: true,
                resolved_by_user: user, // TODO
                resolved_at: resolvedAt,
              },
            }
          }
        })
      },
      [updateData]
    )
  )

  useSocketListener(
    socket,
    'reopen-thread',
    useCallback(
      (threadId: ThreadId) => {
        updateData(value => {
          if (value) {
            const thread = value[threadId] ?? { messages: [] }

            return {
              ...value,
              [threadId]: {
                ...thread,
                resolved: undefined,
                resolved_by_user: undefined,
                resolved_at: undefined,
              },
            }
          }
        })
      },
      [updateData]
    )
  )

  useSocketListener(
    socket,
    'delete-thread',
    useCallback(
      (threadId: ThreadId) => {
        updateData(value => {
          if (value) {
            const _value = { ...value }
            delete _value[threadId]
            return _value
          }
        })
      },
      [updateData]
    )
  )

  useSocketListener(
    socket,
    'new-comment-threads',
    useCallback(
      (threads: any) => {
        updateData(prevState => {
          const newThreads = { ...prevState }
          for (const threadId of Object.keys(threads)) {
            const thread = threads[threadId]
            const newThreadData: ReviewPanelCommentThread = {
              messages: [],
              resolved: thread.resolved,
              resolved_at: thread.resolved_at,
              resolved_by_user_id: thread.resolved_by_user_id,
              resolved_by_user: thread.resolved_by_user,
            }
            for (const message of thread.messages) {
              newThreadData.messages.push(parseThreadMessage(message))
            }
            newThreads[threadId as ThreadId] = newThreadData
          }
          return newThreads
        })
      },
      [updateData]
    )
  )

  const actions = useMemo(() => {
    if (!currentDocument) {
      return
    }

    const actions = {
      async addComment(pos: number, text: string, content: string) {
        const threadId = RangesTracker.generateId() as ThreadId

        await postJSON(`/project/${projectId}/thread/${threadId}/messages`, {
          body: { content },
        })

        sendEvent('rp-new-comment', {
          size: content.length,
          'mentions-count': countMentionedUsers(content),
        })

        const op: CommentOperation = {
          c: text,
          p: pos,
          t: threadId,
        }

        currentDocument.submitOp(op)
      },
      async resolveThread(threadId: string, docId: string) {
        await postJSON(
          `/project/${projectId}/doc/${docId}/thread/${threadId}/resolve`
        )
        sendEvent('rp-comment-resolve', { view: reviewPanelView })
      },
      async reopenThread(threadId: string, docId: string) {
        await postJSON(
          `/project/${projectId}/doc/${docId}/thread/${threadId}/reopen`
        )
        sendEvent('rp-comment-reopen')
      },
      async deleteThread(threadId: string, docId: string) {
        await deleteJSON(
          `/project/${projectId}/doc/${docId}/thread/${threadId}`
        )
        if (docId === currentDocument.doc_id) {
          currentDocument.ranges?.removeCommentId(threadId)
        }
        sendEvent('rp-comment-delete')
      },
      async addMessage(threadId: ThreadId, content: string) {
        await postJSON(`/project/${projectId}/thread/${threadId}/messages`, {
          body: { content },
        })

        sendEvent('rp-comment-reply', {
          view: reviewPanelView,
          size: content.length,
          thread: threadId,
          'mentions-count': countMentionedUsers(content),
        })
      },
      async editMessage(
        threadId: ThreadId,
        commentId: CommentId,
        content: string
      ) {
        await postJSON(
          `/project/${projectId}/thread/${threadId}/messages/${commentId}/edit`,
          { body: { content } }
        )
        updateData(value =>
          applyMessageEdit(value, threadId, commentId, content)
        )
      },
      async deleteMessage(threadId: ThreadId, commentId: CommentId) {
        await deleteJSON(
          `/project/${projectId}/thread/${threadId}/messages/${commentId}`
        )
      },
      async deleteOwnMessage(threadId: ThreadId, commentId: CommentId) {
        await deleteJSON(
          `/project/${projectId}/thread/${threadId}/own-messages/${commentId}`
        )
      },
    }

    if (isHistoryOT) {
      // Reviewers use the HTTP API, as only web knows who started a thread.
      const httpActions = { ...actions }

      const lifecycleRoute = (docId: string): 'doc' | 'snapshot' | 'http' => {
        if (!permissions.resolveAllComments) return 'http'
        return docId === currentDocument.doc_id ? 'doc' : 'snapshot'
      }

      const lifecycleAction =
        (
          name: 'resolveThread' | 'reopenThread' | 'deleteThread',
          makeOp: (
            threadId: string
          ) => SetCommentStateOperation | DeleteCommentOperation,
          sendAnalytics: () => void
        ) =>
        async (threadId: string, docId: string) => {
          switch (lifecycleRoute(docId)) {
            case 'http':
              await httpActions[name](threadId, docId)
              return
            case 'doc':
              currentDocument.historyOTShareDoc.submitOp([makeOp(threadId)])
              // send now rather than after the batching delay, so other clients
              // see the change as it happens; a no-op while disconnected
              currentDocument.flush()
              view.dispatch({
                effects: rangesUpdatedEffect.of(null),
              })
              break
            case 'snapshot':
              // Where history owns the file tree a doc's id is its pathname.
              applyHistoryOtChange([
                Operation.editFile(docId, makeOp(threadId)),
              ])
              break
          }
          sendAnalytics()
        }

      // TODO: dispatch on view instead?
      Object.assign(actions, {
        async addComment(pos: number, text: string, content: string) {
          const threadId = RangesTracker.generateId() as ThreadId // TODO

          await postJSON(`/project/${projectId}/thread/${threadId}/messages`, {
            body: { content },
          })

          sendEvent('rp-new-comment', {
            size: content.length,
            'mentions-count': countMentionedUsers(content),
          })

          const trackedDeletes = trackedDeletesFromState(view.state)
          pos = trackedDeletes.toSnapshot(pos)
          const ranges = [new Range(pos, text.length)]
          const op = new AddCommentOperation(
            threadId,
            ranges,
            false,
            fileTreeIsInHistory() && userId ? userId : undefined
          )
          currentDocument.historyOTShareDoc.submitOp([op])
          view.dispatch({
            effects: rangesUpdatedEffect.of(null),
          })
        },
        resolveThread: lifecycleAction(
          'resolveThread',
          threadId =>
            new SetCommentStateOperation(
              threadId,
              // Where history owns the file tree, the comment records who
              // resolved it and when. Below that, the op goes through
              // document-updater, which only knows true.
              fileTreeIsInHistory() && userId
                ? { userId, ts: new Date() }
                : true
            ),
          () => sendEvent('rp-comment-resolve', { view: reviewPanelView })
        ),
        reopenThread: lifecycleAction(
          'reopenThread',
          threadId => new SetCommentStateOperation(threadId, false),
          () => sendEvent('rp-comment-reopen')
        ),
        deleteThread: lifecycleAction(
          'deleteThread',
          threadId => new DeleteCommentOperation(threadId),
          () => sendEvent('rp-comment-delete')
        ),
      })

      if (outboxActions) {
        const outbox = outboxActions
        const onlineActions = { ...actions }
        // Kept on the device before anything else happens, and sent from there: a
        // comment's highlight is not added for text that could be lost. Where the
        // device will not keep it, it is sent as without offline mode.
        const keep = async (threadId: ThreadId, content: string) => {
          try {
            await outbox.add({
              id: RangesTracker.generateId(),
              threadId,
              content,
            })
            return true
          } catch (error) {
            debugConsole.error(error)
            return false
          }
        }
        // Sent as without offline mode only where the outbox does not contain
        // the message: one it contains would be sent later, undoing the change.
        const queueChange = async (
          id: CommentId,
          change: () => Promise<boolean>,
          online: () => Promise<void>
        ) => {
          let changed: boolean
          try {
            changed = await change()
          } catch (error) {
            if (await outbox.mayContain(id)) throw error
            debugConsole.error(error)
            await online()
            return
          }
          if (!changed) {
            throw new Error('comment message deleted or refused here')
          }
        }
        Object.assign(actions, {
          async addComment(pos: number, text: string, content: string) {
            const threadId = RangesTracker.generateId() as ThreadId
            if (!(await keep(threadId, content))) {
              await onlineActions.addComment(pos, text, content)
              return
            }

            sendEvent('rp-new-comment', {
              size: content.length,
              'mentions-count': countMentionedUsers(content),
            })

            const trackedDeletes = trackedDeletesFromState(view.state)
            pos = trackedDeletes.toSnapshot(pos)
            const ranges = [new Range(pos, text.length)]
            const op = new AddCommentOperation(
              threadId,
              ranges,
              false,
              fileTreeIsInHistory() && userId ? userId : undefined
            )
            currentDocument.historyOTShareDoc.submitOp([op])
            view.dispatch({
              effects: rangesUpdatedEffect.of(null),
            })
          },
          async addMessage(threadId: ThreadId, content: string) {
            if (!(await keep(threadId, content))) {
              await onlineActions.addMessage(threadId, content)
              return
            }
            sendEvent('rp-comment-reply', {
              view: reviewPanelView,
              size: content.length,
              thread: threadId,
              'mentions-count': countMentionedUsers(content),
            })
          },
          async editMessage(
            threadId: ThreadId,
            commentId: CommentId,
            content: string
          ) {
            await queueChange(
              commentId,
              () => outbox.edit({ id: commentId, threadId, content }),
              () => onlineActions.editMessage(threadId, commentId, content)
            )
          },
          async deleteMessage(threadId: ThreadId, commentId: CommentId) {
            await queueChange(
              commentId,
              () => outbox.remove({ id: commentId, threadId }),
              () => onlineActions.deleteMessage(threadId, commentId)
            )
          },
          async deleteOwnMessage(threadId: ThreadId, commentId: CommentId) {
            await queueChange(
              commentId,
              () =>
                outbox.remove({ id: commentId, threadId, ownMessage: true }),
              () => onlineActions.deleteOwnMessage(threadId, commentId)
            )
          },
          // Its messages not yet sent go with it once it is deleted, so nothing
          // brings it back.
          async deleteThread(threadId: ThreadId, docId: string) {
            await onlineActions.deleteThread(threadId, docId)
            await outbox.removeThread(threadId)
          },
        })
      }
    }

    return actions
  }, [
    view,
    reviewPanelView,
    currentDocument,
    projectId,
    isHistoryOT,
    updateData,
    applyHistoryOtChange,
    sendEvent,
    permissions,
    outboxActions,
    userId,
  ])

  if (!actions) {
    return null
  }

  return (
    <ThreadsActionsContext.Provider value={actions}>
      <ThreadsStatusContext.Provider value={status}>
        <ThreadsContext.Provider value={shownThreads}>
          <ReviewPanelThreadsStatus />
          {children}
        </ThreadsContext.Provider>
      </ThreadsStatusContext.Provider>
    </ThreadsActionsContext.Provider>
  )
}

export const useThreadsContext = () => {
  return useContext(ThreadsContext)
}

export const useThreadsActionsContext = () => {
  const context = useContext(ThreadsActionsContext)
  if (!context) {
    throw new Error(
      'useThreadsActionsContext is only available inside ThreadsProvider'
    )
  }
  return context
}

export const useThreadsStatus = () => useContext(ThreadsStatusContext)
