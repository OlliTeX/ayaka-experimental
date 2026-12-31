import { expect } from 'chai'
import { act, render } from '@testing-library/react'
import sinon from 'sinon'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'

const OPEN_PATH =
  '../../../../../frontend/js/features/ide-react/context/file-tree-open-context'
const EDITOR_MANAGER_PATH =
  '../../../../../frontend/js/features/ide-react/context/editor-manager-context'
const EDITOR_OPEN_PATH =
  '../../../../../frontend/js/features/ide-react/context/editor-open-doc-context'
const EDITOR_PROPERTIES_PATH =
  '../../../../../frontend/js/features/ide-react/context/editor-properties-context'
const LAYOUT_PATH = '../../../../../frontend/js/shared/context/layout-context'
const PROJECT_PATH = '../../../../../frontend/js/shared/context/project-context'
const IDE_REACT_PATH =
  '../../../../../frontend/js/features/ide-react/context/ide-react-context'
const FILE_TREE_DATA_PATH = '../../../../../frontend/js/shared/context/file-tree-data-context'
const SNAPSHOT_PATH =
  '../../../../../frontend/js/features/ide-react/context/snapshot-context'

describe('FileTreeOpenProvider history renames', function () {
  let originals: Map<string, any>

  function stub(path: string, exports: Record<string, any>) {
    const resolved = require.resolve(path)
    originals.set(resolved, require.cache[resolved])
    require.cache[resolved] = {
      id: resolved,
      filename: resolved,
      loaded: true,
      exports: { __esModule: true, ...exports },
    }
  }

  beforeEach(function () {
    originals = new Map()
    const openPath = require.resolve(OPEN_PATH)
    originals.set(openPath, require.cache[openPath])
    delete require.cache[openPath]
  })

  afterEach(function () {
    for (const [resolved, original] of originals) {
      if (original) require.cache[resolved] = original
      else delete require.cache[resolved]
    }
    sinon.restore()
  })

  it('opens the root document when the current document is removed', async function () {
    const eventEmitter = new IdeEventEmitter()
    const openDocWithId = sinon.stub().resolves()
    const openInitialDoc = sinon.stub().resolves()
    const openFileWithId = sinon.stub()

    stub(EDITOR_MANAGER_PATH, {
      useEditorManagerContext: () => ({
        openDocWithId,
        openInitialDoc,
        openFileWithId,
      }),
    })
    stub(EDITOR_OPEN_PATH, {
      useEditorOpenDocContext: () => ({ currentDocumentId: 'old.tex' }),
    })
    stub(EDITOR_PROPERTIES_PATH, {
      useEditorPropertiesContext: () => ({ showVisualForFile: () => false }),
    })
    stub(LAYOUT_PATH, { useLayoutContext: () => ({ setOpenFile: () => {} }) })
    stub(PROJECT_PATH, {
      useProjectContext: () => ({
        project: { rootDocId: 'root.tex', owner: { _id: 'owner' } },
      }),
    })
    stub(IDE_REACT_PATH, {
      useIdeReactContext: () => ({ eventEmitter, projectJoined: true }),
    })
    stub(FILE_TREE_DATA_PATH, {
      useFileTreeData: () => ({ fileTreeData: { _id: 'root', docs: [], folders: [], fileRefs: [] } }),
    })
    stub(SNAPSHOT_PATH, {
      useSnapshotContext: () => ({
        historyOt: false,
        historyOtReady: true,
        resolveInitialRootDoc: async () => 'root.tex',
      }),
    })

    const { FileTreeOpenProvider } = await import(
      '@/features/ide-react/context/file-tree-open-context'
    )
    render(<FileTreeOpenProvider>{null}</FileTreeOpenProvider>)

    act(() => {
      eventEmitter.emit('docs:renamed', [
        { pathname: 'old.tex', newPathname: '' },
      ])
    })

    expect(openDocWithId).to.have.been.calledOnceWith('root.tex')
    expect(openInitialDoc).not.to.have.been.called
  })
})
