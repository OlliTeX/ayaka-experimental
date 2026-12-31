import { expect } from 'chai'
import sinon from 'sinon'
import { act, renderHook } from '@testing-library/react'
import { ErrorBoundary } from 'react-error-boundary'
import * as LayoutContext from '@/shared/context/layout-context'
import * as HistoryContext from '@/features/history/context/history-context'
import * as EditorManagerContext from '@/features/ide-react/context/editor-manager-context'
import * as FileTreeDataContext from '@/shared/context/file-tree-data-context'
import * as Api from '@/features/history/services/api'
import { useRestoreProject } from '@/features/history/context/hooks/use-restore-project'
import { RestoreProjectResponse } from '@/features/history/services/types/restore-file'
import { Folder } from '@ol-types/folder'

const mongoRestoredEntities: RestoreProjectResponse = [
  { id: 'doc-1', type: 'doc', path: 'main.tex' },
]

const historyOtRestoredPaths: RestoreProjectResponse = {
  paths: ['main.tex'],
  version: 6,
}

const emptyTree: Folder = {
  _id: 'root-folder',
  name: 'rootFolder',
  docs: [],
  fileRefs: [],
  folders: [],
}

const treeWithRestoredDoc: Folder = {
  ...emptyTree,
  docs: [{ _id: 'doc-1', name: 'main.tex' }],
}

// Where history owns the file tree, buildFileTree names an entity by its pathname.
const treeWithRestoredPath: Folder = {
  ...emptyTree,
  docs: [{ _id: 'main.tex', name: 'main.tex' }],
}

describe('useRestoreProject', function () {
  let openDocWithId: sinon.SinonSpy
  let openFileWithId: sinon.SinonSpy
  let restoreView: sinon.SinonSpy
  let onError: sinon.SinonSpy
  let fileTreeDataStub: sinon.SinonStub
  let resolveRestore: (value: RestoreProjectResponse) => void
  let clock: sinon.SinonFakeTimers | undefined

  beforeEach(function () {
    openDocWithId = sinon.spy()
    openFileWithId = sinon.spy()
    restoreView = sinon.spy()
    onError = sinon.spy()

    sinon
      .stub(LayoutContext, 'useLayoutContext')
      .returns({ restoreView } as any)
    sinon.stub(HistoryContext, 'useHistoryContext').returns({
      selection: { selectedFile: { pathname: 'main.tex' } },
    } as any)
    sinon.stub(EditorManagerContext, 'useEditorManagerContext').returns({
      openDocWithId,
      openFileWithId,
      getCurrentDocumentId: () => null,
    } as any)
    fileTreeDataStub = sinon
      .stub(FileTreeDataContext, 'useFileTreeData')
      .returns({ fileTreeData: emptyTree } as any)

    sinon.stub(Api, 'restoreProjectToVersion').callsFake(
      () =>
        new Promise(resolve => {
          resolveRestore = resolve
        })
    )
  })

  afterEach(function () {
    sinon.restore()
    clock?.restore()
  })

  function renderRestoreProjectHook() {
    return renderHook(() => useRestoreProject(), {
      wrapper: ({ children }) => (
        <ErrorBoundary fallback={<></>} onError={onError}>
          {children}
        </ErrorBoundary>
      ),
    })
  }

  describe('mongo-addressed restore (non-history-ot)', function () {
    it('opens the restored file immediately when the file tree already has it', async function () {
      fileTreeDataStub.returns({ fileTreeData: treeWithRestoredDoc } as any)
      const { result } = renderRestoreProjectHook()

      act(() => {
        result.current.restoreProject('project-1', 5)
      })
      await act(async () => {
        resolveRestore(mongoRestoredEntities)
      })

      expect(openDocWithId).to.have.been.calledWith('doc-1')
      expect(restoreView).to.have.been.called
      expect(result.current.isRestoring).to.be.false
    })

    it('waits for the file tree to catch up before opening the restored file', async function () {
      const { result, rerender } = renderRestoreProjectHook()

      act(() => {
        result.current.restoreProject('project-1', 5)
      })
      await act(async () => {
        resolveRestore(mongoRestoredEntities)
      })

      // the file tree hasn't caught up yet: still waiting, nothing opened
      expect(result.current.isRestoring).to.be.true
      expect(openDocWithId).not.to.have.been.called

      // the socket update lands
      fileTreeDataStub.returns({ fileTreeData: treeWithRestoredDoc } as any)
      rerender()

      expect(openDocWithId).to.have.been.calledWith('doc-1')
      expect(restoreView).to.have.been.called
      expect(result.current.isRestoring).to.be.false
    })

    it('gives up if the file tree never catches up', async function () {
      clock = sinon.useFakeTimers()
      const { result } = renderRestoreProjectHook()

      act(() => {
        result.current.restoreProject('project-1', 5)
      })
      await act(async () => {
        resolveRestore(mongoRestoredEntities)
      })

      expect(result.current.isRestoring).to.be.true

      act(() => {
        clock!.tick(3000)
      })

      expect(onError).to.have.been.called
      expect(openDocWithId).not.to.have.been.called
    })
  })

  describe('pathname-addressed restore (history-ot)', function () {
    // A restore that edited the docs in place leaves the tree as it was, and the
    // version the snapshot reports only moves for a change to the file set: there
    // is nothing to wait for, and waiting would never end.
    it('opens a file the tree already holds without waiting', async function () {
      fileTreeDataStub.returns({ fileTreeData: treeWithRestoredPath } as any)
      const { result } = renderRestoreProjectHook()

      act(() => {
        result.current.restoreProject('project-1', 6)
      })
      await act(async () => {
        resolveRestore(historyOtRestoredPaths)
      })

      expect(openDocWithId).to.have.been.calledWith('main.tex')
      expect(restoreView).to.have.been.called
      expect(result.current.isRestoring).to.be.false
    })

    it('waits for a pathname the restore added to reach the file tree', async function () {
      const { result, rerender } = renderRestoreProjectHook()

      act(() => {
        result.current.restoreProject('project-1', 6)
      })
      await act(async () => {
        resolveRestore(historyOtRestoredPaths)
      })

      // the tree has no file at that pathname yet: still waiting, nothing opened
      expect(result.current.isRestoring).to.be.true
      expect(openDocWithId).not.to.have.been.called

      // the socket update lands
      fileTreeDataStub.returns({ fileTreeData: treeWithRestoredPath } as any)
      rerender()

      expect(openDocWithId).to.have.been.calledWith('main.tex')
      expect(restoreView).to.have.been.called
      expect(result.current.isRestoring).to.be.false
    })
  })
})
