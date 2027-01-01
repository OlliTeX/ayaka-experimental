import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import type { SetStateAction } from 'react'
import { ThreadsLoader } from '../../../../../frontend/js/features/review-panel/utils/threads-loader'
import type { Threads } from '../../../../../frontend/js/features/review-panel/context/threads-context'
import type { ThreadCache } from '../../../../../frontend/js/infrastructure/offline-mode'
import * as errorReporter from '../../../../../frontend/js/infrastructure/error-reporter'

const THREADS_URL = 'express:/project/:projectId/threads'

const message = (id: string, content: string) => ({
  id,
  content,
  timestamp: 0,
  user: { id: 'user-1', email: 'user@example.com', first_name: 'User' },
})

const threadOf = (...messages: ReturnType<typeof message>[]) => ({ messages })
const keptCopy = () =>
  ({ 'thread-1': threadOf(message('m1', 'kept')) }) as Threads
const hangs = () => new Promise<never>(() => {})
const deleteThread =
  (threadId: string) =>
  (threads: Threads | undefined): Threads | undefined => {
    if (!threads) return threads
    const { [threadId as keyof Threads]: _deleted, ...rest } = threads
    return rest as Threads
  }

describe('ThreadsLoader', function () {
  let clock: sinon.SinonFakeTimers
  let captureException: sinon.SinonStub
  let threads: Threads | undefined
  let loadFailed: boolean
  let loader: ThreadsLoader | undefined
  let originalWindowSetTimeout: typeof window.setTimeout
  let originalWindowClearTimeout: typeof window.clearTimeout

  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
    captureException = sinon.stub(errorReporter, 'captureException')
    originalWindowSetTimeout = window.setTimeout
    originalWindowClearTimeout = window.clearTimeout
    clock = sinon.useFakeTimers()
    window.setTimeout = globalThis.setTimeout
    window.clearTimeout = globalThis.clearTimeout
    threads = undefined
    loadFailed = false
    loader = undefined
  })

  afterEach(function () {
    loader?.stop()
    clock.restore()
    window.setTimeout = originalWindowSetTimeout
    window.clearTimeout = originalWindowClearTimeout
    captureException.restore()
    fetchMock.removeRoutes().clearHistory()
  })

  async function tickAsync(ms: number) {
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
      clock.tick(Math.min(1000, ms - elapsed))
      for (let i = 0; i < 100; i++) await Promise.resolve()
    }
    for (let i = 0; i < 100; i++) await Promise.resolve()
  }

  function load(read: ThreadCache['read'] = async () => undefined) {
    const started = new ThreadsLoader(
      'project-1',
      { read, keep: async () => {} },
      (update: SetStateAction<Threads | undefined>) => {
        threads = typeof update === 'function' ? update(threads) : update
      },
      failed => {
        loadFailed = failed
      }
    )
    started.load()
    loader = started
    return started
  }

  const fetches = () => fetchMock.callHistory.calls(THREADS_URL).length

  it('retries a failed fetch and applies the next answer', async function () {
    let calls = 0
    fetchMock.get(THREADS_URL, () => {
      calls++
      return calls === 1 ? 500 : { 'thread-1': threadOf(message('m1', 'from chat')) }
    })
    load()

    await tickAsync(2000)

    expect(threads).to.have.key('thread-1')
    expect(loadFailed).to.equal(false)
  })

  it('shows the device copy when chat does not answer', async function () {
    fetchMock.get(THREADS_URL, hangs)
    load(async () => keptCopy())

    await tickAsync(10000)

    expect(threads).to.have.key('thread-1')
  })

  it('replays an update that landed during a device read', async function () {
    fetchMock.get(THREADS_URL, hangs)
    let answerFirstRead!: (threads: Threads) => void
    const firstRead = new Promise<Threads>(resolve => {
      answerFirstRead = resolve
    })
    const copy = {
      'thread-1': threadOf(message('m1', 'kept')),
      'thread-2': threadOf(message('m2', 'deleted meanwhile')),
    } as Threads
    let reads = 0
    const started = load(async () => (++reads === 1 ? await firstRead : copy))

    await tickAsync(10000)
    expect(reads).to.equal(1)

    started.update(deleteThread('thread-2'))
    answerFirstRead(copy)
    await tickAsync(0)

    expect(threads).to.have.key('thread-1')
    expect(threads).not.to.have.key('thread-2')
  })

  it('warns when chat and the device do not answer', async function () {
    fetchMock.get(THREADS_URL, 500)
    load(hangs)

    await tickAsync(5000)

    expect(loadFailed).to.equal(true)
  })

  it('does not retry a fetch chat refused for good', async function () {
    fetchMock.get(THREADS_URL, 403)
    load()

    await tickAsync(600000)

    expect(fetches()).to.equal(1)
  })

  it('reports a run of failed fetches once', async function () {
    fetchMock.get(THREADS_URL, 500)
    load()

    await tickAsync(7000)

    expect(fetches()).to.equal(3)
    expect(captureException).to.have.been.calledOnce
  })

  it('clears the warning once a slow fetch shows the device copy', async function () {
    let calls = 0
    fetchMock.get(THREADS_URL, async () => {
      calls++
      return calls === 1 ? 500 : await hangs()
    })
    let reads = 0
    load(async () => (++reads === 1 ? undefined : keptCopy()))

    await tickAsync(5000)
    expect(loadFailed).to.equal(true)

    await tickAsync(10000)
    expect(threads).to.have.key('thread-1')
    expect(loadFailed).to.equal(false)
  })
})
