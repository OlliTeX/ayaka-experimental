import { expect } from 'chai'
import { EventEmitter } from 'events'
import sinon from 'sinon'
import { FC, ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import {
  AddCommentOperation,
  HISTORY_FILE_TREE_STAGE,
  Range,
  SetCommentStateOperation,
  Snapshot,
  StringFileData,
} from '@overleaf/editor-core'
import useProjectRanges, { projectRangesKey } from '../../../../../frontend/js/features/review-panel/hooks/use-project-ranges'
import { ProjectContext } from '../../../../../frontend/js/shared/context/project-context'
import { ConnectionContext } from '../../../../../frontend/js/features/ide-react/context/connection-context'
import { SnapshotContext } from '../../../../../frontend/js/features/ide-react/context/snapshot-context'

describe('useProjectRanges', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 1)
  })

  const setup = (
    snapshot: StringFileData,
    refresh: sinon.SinonStub = sinon.stub().resolves()
  ) => {
    const projectSnapshot = {
      refresh,
      getDocs: () => new Map([['main.tex', { data: snapshot }]]),
    }
    const socket = new EventEmitter()

    const wrapper: FC<{ children: ReactNode }> = ({ children }) => (
      <ProjectContext.Provider
        value={{ projectId: 'project-1', projectSnapshot } as any}
      >
        <ConnectionContext.Provider value={{ socket } as any}>
          <SnapshotContext.Provider value={{ historyOt: false } as any}>
            {children}
          </SnapshotContext.Provider>
        </ConnectionContext.Provider>
      </ProjectContext.Provider>
    )

    const view = renderHook(() => useProjectRanges(), { wrapper })

    return { ...view, projectSnapshot, socket, refresh }
  }

  const docRanges = (result: {
    current: ReturnType<typeof useProjectRanges>
  }) => result.current.projectRanges!.get('main.tex')!

  it('builds ranges from the snapshot on mount', async function () {
    const snapshot = new StringFileData('hello world')
    new AddCommentOperation('thread-1', [new Range(0, 5)]).apply(snapshot)

    const { result } = setup(snapshot)

    await waitFor(() => expect(result.current.loading).to.be.false)
    const { comments } = docRanges(result)
    expect(comments).to.have.length(1)
    expect(comments[0].op.c).to.equal('hello')
  })

  it('clears loading and reports the error when the refresh fails', async function () {
    const snapshot = new StringFileData('hello world')
    const refresh = sinon.stub().rejects(new Error('refresh failed'))

    const { result } = setup(snapshot, refresh)

    await waitFor(() => expect(result.current.loading).to.be.false)
    expect(result.current.error).to.be.an('error')
    expect(result.current.projectRanges).to.be.undefined
  })

  describe('when history holds the file tree', function () {
    beforeEach(function () {
      window.metaAttributesCache.set(
        'ol-otMigrationStage',
        HISTORY_FILE_TREE_STAGE
      )
    })

    it('reads the live snapshot again when its comments change', async function () {
      const snapshot = Snapshot.fromRaw({
        files: {
          'main.tex': {
            content: 'hello world',
            comments: [{ id: 'thread-1', ranges: [{ pos: 0, length: 5 }] }],
          },
        },
      })
      const socket = new EventEmitter()
      let commentRevision = 0

      const wrapper: FC<{ children: ReactNode }> = ({ children }) => (
        <ProjectContext.Provider value={{ projectId: 'project-1' } as any}>
          <ConnectionContext.Provider value={{ socket } as any}>
            <SnapshotContext.Provider
              value={
                {
                  historyOt: true,
                  snapshot,
                  snapshotRevision: 0,
                  docContentRevision: 0,
                  commentRevision,
                } as any
              }
            >
              {children}
            </SnapshotContext.Provider>
          </ConnectionContext.Provider>
        </ProjectContext.Provider>
      )

      const { result, rerender } = renderHook(() => useProjectRanges(), {
        wrapper,
      })
      await waitFor(() => expect(result.current.loading).to.be.false)
      expect(docRanges(result).comments[0].resolved).to.be.false

      new SetCommentStateOperation('thread-1', true).apply(
        snapshot.getFile('main.tex')!.data as StringFileData
      )
      commentRevision += 1
      rerender()

      await waitFor(
        () => expect(docRanges(result).comments[0].resolved).to.be.true
      )
    })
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
