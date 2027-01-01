import { expect } from 'chai'
import sinon from 'sinon'
import { act, renderHook, waitFor } from '@testing-library/react'
import * as ProjectContext from '@/shared/context/project-context'
import * as ConnectionContext from '@/features/ide-react/context/connection-context'
import { debugConsole } from '@/utils/debugging'
import useProjectRanges, {
  projectRangesKey,
} from '@/features/review-panel/hooks/use-project-ranges'

describe('useProjectRanges snapshot refresh', function () {
  let projectSnapshot: {
    refresh: sinon.SinonStub
    getDocs: sinon.SinonStub
  }
  let socket: { on: sinon.SinonSpy; removeListener: sinon.SinonSpy }

  beforeEach(function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 1)
    projectSnapshot = {
      refresh: sinon.stub(),
      getDocs: sinon.stub().returns(new Map()),
    }
    socket = { on: sinon.spy(), removeListener: sinon.spy() }

    sinon.stub(ProjectContext, 'useProjectContext').returns({
      projectId: 'project-1',
      projectSnapshot,
    } as any)
    sinon.stub(ConnectionContext, 'useConnectionContext').returns({
      socket,
    } as any)
    sinon.stub(debugConsole, 'error')
  })

  afterEach(function () {
    sinon.restore()
  })

  it('clears loading and exposes a refresh failure', async function () {
    const failure = new Error('snapshot refresh failed')
    projectSnapshot.refresh.rejects(failure)

    const { result } = renderHook(() => useProjectRanges())

    await waitFor(() => expect(result.current.loading).to.be.false)
    expect(result.current.error).to.equal(failure)
    expect(result.current.projectRanges).to.equal(undefined)
  })

  it('handles a failed refresh triggered by a new comment', async function () {
    const failure = new Error('comment refresh failed')
    projectSnapshot.refresh.onFirstCall().resolves()
    projectSnapshot.refresh.onSecondCall().rejects(failure)

    const { result } = renderHook(() => useProjectRanges())
    await waitFor(() => expect(result.current.loading).to.be.false)

    const listenerCall = socket.on
      .getCalls()
      .find(call => call.args[0] === 'new-comment')
    expect(listenerCall).to.exist

    act(() => listenerCall!.args[1]())
    await waitFor(() => expect(result.current.error).to.equal(failure))
    expect(result.current.loading).to.be.false
  })

  it('builds ranges and clears loading after a successful refresh', async function () {
    projectSnapshot.refresh.resolves()

    const { result } = renderHook(() => useProjectRanges())

    await waitFor(() => expect(result.current.loading).to.be.false)
    expect(result.current.error).to.equal(undefined)
    expect(result.current.projectRanges).to.be.instanceOf(Map)
    expect(result.current.projectRanges?.size).to.equal(0)
  })
})

describe('projectRangesKey', function () {
  const doc = { path: 'main.tex', doc: { id: 'doc-1' } } as any

  it('uses the pathname in history and the mongo id below it', function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 1)
    expect(projectRangesKey(doc)).to.equal('main.tex')

    window.metaAttributesCache.set('ol-otMigrationStage', 0)
    expect(projectRangesKey(doc)).to.equal('doc-1')
  })

  it('keeps using the pathname at later history stages', function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 11)
    expect(projectRangesKey(doc)).to.equal('main.tex')
  })
})
