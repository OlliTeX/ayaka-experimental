import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { FC, PropsWithChildren } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { useCommentOutbox } from '@/features/review-panel/hooks/use-comment-outbox'
import { EditorSessionContext } from '@/features/ide-react/context/editor-session-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { createIdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'
import type {
  CommentOutbox,
  QueuedCommentMessage,
  QueuedRemoval,
  SettledSend,
} from '@/infrastructure/offline-mode'

const PROJECT_ID = 'project-1'
const THREAD = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const OTHER_THREAD = 'dddddddddddddddddddddddd'
const FIRST = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const SECOND = 'cccccccccccccccccccccccc'
const SEND_URL =
  'express:/project/:projectId/thread/:threadId/messages'
const EDIT_URL =
  'express:/project/:projectId/thread/:threadId/messages/:messageId/edit'
const DELETE_OWN_URL =
  'express:/project/:projectId/thread/:threadId/own-messages/:messageId'

/** In-memory equivalent of the durable outbox contract used by the hook. */
class MemoryOutbox implements CommentOutbox {
  messages: QueuedCommentMessage[]

  constructor(messages: QueuedCommentMessage[] = []) {
    this.messages = messages.map(message => ({ ...message }))
  }

  async list() {
    return this.messages.map(message => ({ ...message }))
  }

  async add(message: QueuedCommentMessage) {
    this.messages.push({ ...message })
  }

  async edit(message: QueuedCommentMessage) {
    const existing = this.messages.find(({ id }) => id === message.id)
    if (!existing || existing.refused || existing.deleted) return false
    this.messages = this.messages.map(item =>
      item.id === message.id
        ? { ...item, content: message.content, sent: true }
        : item
    )
    return true
  }

  async remove(message: QueuedRemoval) {
    const existing = this.messages.find(({ id }) => id === message.id)
    if (existing?.refused) return false
    if (existing && !existing.sent && !existing.offered) {
      this.messages = this.messages.filter(({ id }) => id !== message.id)
      return true
    }
    const deletion = {
      ...(existing ?? message),
      content: existing?.content ?? '',
      createdAt: message.createdAt,
      sent: true,
      deleted: true,
      ownMessage: message.ownMessage,
    }
    this.messages = [
      ...this.messages.filter(({ id }) => id !== message.id),
      deletion,
    ]
    return true
  }

  async removeThread(threadId: string) {
    this.messages = this.messages.filter(
      message => message.threadId !== threadId
    )
  }

  async settle(id: string, content: string): Promise<SettledSend> {
    const current = this.messages.find(message => message.id === id)
    if (!current || current.deleted || current.content !== content) {
      return 'gone'
    }
    this.messages = this.messages.filter(message => message.id !== id)
    return 'done'
  }

  async offer(id: string) {
    const current = this.messages.find(message => message.id === id)
    if (!current || current.deleted) return false
    current.offered = true
    return true
  }

  async refuse(id: string) {
    const current = this.messages.find(message => message.id === id)
    if (current) current.refused = true
  }

  async forget(id: string) {
    this.messages = this.messages.filter(message => message.id !== id)
  }

  async forgetRefused(ids: string[]) {
    this.messages = this.messages.filter(
      message => !ids.includes(message.id) || !message.refused
    )
  }
}

function sentIds() {
  return fetchMock.callHistory
    .calls(SEND_URL)
    .map(call => JSON.parse(call.options.body as string).id)
}

describe('useCommentOutbox', function () {
  let originalAbortSignal: typeof AbortSignal

  beforeEach(function () {
    originalAbortSignal = globalThis.AbortSignal
    globalThis.AbortSignal = window.AbortSignal
    sinon.stub(globalThis.AbortSignal, 'timeout').callsFake(
      () => new AbortController().signal
    )
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    sinon.restore()
    fetchMock.removeRoutes().clearHistory()
    globalThis.AbortSignal = originalAbortSignal
  })

  function renderTab(outbox: CommentOutbox, enabled = true) {
    const eventEmitter = createIdeEventEmitter()
    const session = { outbox } as any
    const onLanded = sinon.spy()
    const Wrapper: FC<PropsWithChildren> = ({ children }) => (
      <EditorSessionContext.Provider value={session}>
        <IdeReactContext.Provider value={{ eventEmitter } as any}>
          {children}
        </IdeReactContext.Provider>
      </EditorSessionContext.Provider>
    )
    const view = renderHook(
      () =>
        useCommentOutbox({
          enabled,
          projectId: PROJECT_ID,
          onLanded,
        }),
      { wrapper: Wrapper }
    )
    return { ...view, onLanded }
  }

  it('sends a new message with its client id and settles it', async function () {
    const outbox = new MemoryOutbox()
    fetchMock.post(SEND_URL, { status: 201, body: { content: 'hi' } })
    const { result, onLanded } = renderTab(outbox)

    await act(async () => {
      await result.current!.actions.add({
        id: FIRST,
        threadId: THREAD,
        content: 'hi',
      })
    })
    await waitFor(() => expect(sentIds()).to.deep.equal([FIRST]))
    await waitFor(async () => expect(await outbox.list()).to.be.empty)

    expect(onLanded).to.have.been.calledOnce
    expect(
      JSON.parse(fetchMock.callHistory.calls(SEND_URL)[0].options.body as string)
    ).to.deep.equal({ content: 'hi', id: FIRST })
  })

  it('sends an edit and then a queued own-message deletion', async function () {
    const outbox = new MemoryOutbox([
      {
        id: FIRST,
        threadId: THREAD,
        content: 'old',
        createdAt: 1,
        sent: true,
      },
    ])
    fetchMock.post(EDIT_URL, 204)
    fetchMock.delete(DELETE_OWN_URL, 204)
    const { result } = renderTab(outbox)

    await waitFor(() =>
      expect(fetchMock.callHistory.calls(EDIT_URL)).to.have.length(1)
    )
    await act(async () => {
      await result.current!.actions.remove({
        id: FIRST,
        threadId: THREAD,
        ownMessage: true,
      })
    })
    await waitFor(() =>
      expect(fetchMock.callHistory.calls(DELETE_OWN_URL)).to.have.length(1)
    )

    expect(fetchMock.callHistory.calls(EDIT_URL)).to.have.length(1)
    expect(await outbox.list()).to.be.empty
  })

  it('keeps a finally refused message as dropped and dismisses only that message', async function () {
    const outbox = new MemoryOutbox([
      { id: FIRST, threadId: THREAD, content: 'a', createdAt: 1 },
      { id: SECOND, threadId: OTHER_THREAD, content: 'b', createdAt: 2 },
    ])
    fetchMock.post(SEND_URL, 409)
    const { result } = renderTab(outbox)

    await waitFor(() =>
      expect(result.current?.state.dropped.map(({ id }) => id)).to.deep.equal([
        FIRST,
        SECOND,
      ])
    )
    const shown = result.current!.state.dropped.filter(
      ({ id }) => id === FIRST
    )
    await act(async () => {
      await result.current!.actions.dismissDropped(shown)
    })

    expect((await outbox.list()).map(({ id }) => id)).to.deep.equal([SECOND])
  })

  it('rejects overlong content without changing the stored messages', async function () {
    const outbox = new MemoryOutbox([
      {
        id: FIRST,
        threadId: THREAD,
        content: 'a',
        createdAt: 1,
        refused: true,
      },
    ])
    const { result } = renderTab(outbox)
    const tooLong = 'x'.repeat(10 * 1024 + 1)
    let addFailed = false
    let editFailed = false

    await act(async () => {
      await result
        .current!.actions.add({
          id: SECOND,
          threadId: THREAD,
          content: tooLong,
        })
        .catch(() => {
          addFailed = true
        })
      await result
        .current!.actions.edit({
          id: FIRST,
          threadId: THREAD,
          content: tooLong,
        })
        .catch(() => {
          editFailed = true
        })
    })

    expect(addFailed).to.equal(true)
    expect(editFailed).to.equal(true)
    expect(await outbox.list()).to.deep.equal([
      {
        id: FIRST,
        threadId: THREAD,
        content: 'a',
        createdAt: 1,
        refused: true,
      },
    ])
  })

  it('returns null and does not send when the outbox is disabled', function () {
    const outbox = new MemoryOutbox()
    const { result } = renderTab(outbox, false)

    expect(result.current).to.equal(null)
    expect(fetchMock.callHistory.calls(SEND_URL)).to.be.empty
  })
})
