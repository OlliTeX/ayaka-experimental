import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { FC, PropsWithChildren, useState } from 'react'
import { render, waitFor } from '@testing-library/react'
import { useKeptThreads } from '@/features/review-panel/hooks/use-kept-threads'
import { EditorSessionContext } from '@/features/ide-react/context/editor-session-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'
import type { Threads } from '@/features/review-panel/context/threads-context'
import type { ThreadCache } from '@/infrastructure/offline-mode'

const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'
const THREADS_URL = 'express:/project/:projectId/threads'

function wrapperFor(cache: ThreadCache, eventEmitter: IdeEventEmitter) {
  const session = { threads: cache } as any
  const Wrapper: FC<PropsWithChildren> = ({ children }) => (
    <EditorSessionContext.Provider value={session}>
      <IdeReactContext.Provider value={{ eventEmitter } as any}>
        {children}
      </IdeReactContext.Provider>
    </EditorSessionContext.Provider>
  )
  return Wrapper
}

describe('useKeptThreads', function () {
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
    sinon.restore()
  })

  it('uses direct updates when kept threads are disabled', function () {
    const cache = {
      read: sinon.stub().resolves(undefined),
      keep: sinon.stub().resolves(),
    }
    const setData = sinon.spy()
    const eventEmitter = new IdeEventEmitter()
    const Wrapper = wrapperFor(cache, eventEmitter)
    let latest: ReturnType<typeof useKeptThreads>

    const Capture: FC = () => {
      latest = useKeptThreads({
        enabled: false,
        projectId: PROJECT_ID,
        data: undefined,
        setData,
      })
      return null
    }
    render(
      <Wrapper>
        <Capture />
      </Wrapper>
    )

    latest!.update(threads => threads)

    expect(setData).to.have.been.calledOnce
    expect(cache.keep).not.to.have.been.called
    expect(fetchMock.callHistory.calls(THREADS_URL)).to.be.empty
  })

  it('loads and keeps a successful chat answer', async function () {
    const response = {
      'thread-1': {
        messages: [
          {
            id: 'm1',
            content: 'from chat',
            timestamp: 0,
            user: { id: 'user-1', email: 'user@example.com' },
          },
        ],
      },
    } as Threads
    fetchMock.get(THREADS_URL, response)
    const cache = {
      read: sinon.stub().resolves(undefined),
      keep: sinon.stub().resolves(),
    }
    const eventEmitter = new IdeEventEmitter()
    const Wrapper = wrapperFor(cache, eventEmitter)

    const Capture: FC = () => {
      const [data, setData] = useState<Threads | undefined>()
      useKeptThreads({
        enabled: true,
        projectId: PROJECT_ID,
        data,
        setData,
      })
      return null
    }
    render(
      <Wrapper>
        <Capture />
      </Wrapper>
    )

    await waitFor(() => expect(cache.keep).to.have.been.calledOnce)
    expect(cache.keep.firstCall.args[0]).to.deep.equal(response)
    expect(fetchMock.callHistory.calls(THREADS_URL)).to.have.length(1)
  })
})
