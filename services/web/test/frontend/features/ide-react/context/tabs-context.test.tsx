import { expect } from 'chai'
import { act, render } from '@testing-library/react'
import sinon from 'sinon'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'

const TABS_PATH =
  '../../../../../frontend/js/features/ide-react/context/tabs-context'
const FILE_TREE_OPEN_PATH =
  '../../../../../frontend/js/features/ide-react/context/file-tree-open-context'
const EDITOR_MANAGER_PATH =
  '../../../../../frontend/js/features/ide-react/context/editor-manager-context'
const FILE_TREE_DATA_PATH = '../../../../../frontend/js/shared/context/file-tree-data-context'
const PROJECT_PATH = '../../../../../frontend/js/shared/context/project-context'
const IDE_REACT_PATH =
  '../../../../../frontend/js/features/ide-react/context/ide-react-context'
const USER_SETTINGS_PATH =
  '../../../../../frontend/js/shared/context/user-settings-context'
const ARE_TABS_PATH =
  '../../../../../frontend/js/features/ide-react/hooks/use-are-tabs-enabled'

describe('TabsProvider history renames', function () {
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
    const tabsPath = require.resolve(TABS_PATH)
    originals.set(tabsPath, require.cache[tabsPath])
    delete require.cache[tabsPath]
    window.localStorage.clear()
  })

  afterEach(function () {
    for (const [resolved, original] of originals) {
      if (original) require.cache[resolved] = original
      else delete require.cache[resolved]
    }
    window.localStorage.clear()
    sinon.restore()
  })

  it('follows a renamed document id in the open tabs', async function () {
    const eventEmitter = new IdeEventEmitter()
    const fileTreeData = {
      _id: 'root',
      name: 'rootFolder',
      docs: [
        { _id: 'old.tex', name: 'old.tex' },
        { _id: 'new.tex', name: 'new.tex' },
      ],
      folders: [],
      fileRefs: [],
    }

    stub(FILE_TREE_OPEN_PATH, {
      useFileTreeOpenContext: () => ({ openEntity: null }),
    })
    stub(EDITOR_MANAGER_PATH, {
      useEditorManagerContext: () => ({
        openDocWithId: sinon.stub().resolves(),
        openFileWithId: sinon.stub(),
      }),
    })
    stub(FILE_TREE_DATA_PATH, { useFileTreeData: () => ({ fileTreeData }) })
    stub(PROJECT_PATH, { useProjectContext: () => ({ projectId: 'project123' }) })
    stub(IDE_REACT_PATH, { useIdeReactContext: () => ({ eventEmitter }) })
    stub(USER_SETTINGS_PATH, {
      useUserSettingsContext: () => ({
        userSettings: { previewTabs: false },
      }),
    })
    stub(ARE_TABS_PATH, { useAreTabsEnabled: () => true })

    window.localStorage.setItem(
      'open-tabs:project123',
      JSON.stringify([{ id: 'old.tex', lifetime: 'permanent' }])
    )

    const { TabsProvider, useTabsContext } = await import(
      '@/features/ide-react/context/tabs-context'
    )
    let latest: any
    const Capture = () => {
      latest = useTabsContext()
      return null
    }
    render(
      <TabsProvider>
        <Capture />
      </TabsProvider>
    )
    expect(latest.tabs.map((tab: any) => tab.id)).to.deep.equal(['old.tex'])

    act(() => {
      eventEmitter.emit('docs:renamed', [
        { pathname: 'old.tex', newPathname: 'new.tex' },
      ])
    })

    expect(latest.tabs.map((tab: any) => tab.id)).to.deep.equal(['new.tex'])
  })
})
