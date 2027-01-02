import React, { FC, PropsWithChildren } from 'react'
import { expect } from 'chai'
import sinon from 'sinon'
import path from 'node:path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Snapshot } from '@overleaf/editor-core'
import { LayoutContext } from '@/shared/context/layout-context'
import { ProjectContext } from '@/shared/context/project-context'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { EditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { FileTreePathContext } from '@/features/file-tree/contexts/file-tree-path'
import { EditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import {
  defaultSettings,
  UserSettingsContext,
} from '@/shared/context/user-settings-context'
import { SplitTestContext } from '@/shared/context/split-test-context'
import { RailProvider } from '@/features/ide-react/context/rail-context'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'modules/full-project-search/frontend/js/components/full-project-search-ui.tsx'
  )
)
const abortSignalPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/abort-signal.ts')
)

const makeProjectSnapshot = () =>
  ({
    refresh: sinon.stub().resolves(),
    getDocPaths: sinon.stub().returns(['main.tex']),
    getDocContents: sinon.stub().returns('server text'),
  }) as any

describe('<FullProjectSearchUI /> snapshot routing', function () {
  let originalModules: Array<[string, any]>
  let FullProjectSearchUI: any

  function stub(modulePath: string, exports: Record<string, unknown>) {
    originalModules.push([modulePath, require.cache[modulePath]])
    require.cache[modulePath] = {
      id: modulePath,
      filename: modulePath,
      loaded: true,
      exports: { __esModule: true, ...exports },
    } as any
  }

  beforeEach(async function () {
    originalModules = []
    stub(abortSignalPath, { signalWithTimeout: (signal: AbortSignal) => signal })
    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: FullProjectSearchUI } = await import(
      '@modules/full-project-search/frontend/js/components/full-project-search-ui'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
  })

  function renderSearch({
    historyOt,
    snapshot,
    projectSnapshot = makeProjectSnapshot(),
    awaitBufferedOps = sinon.stub().resolves(),
  }: {
    historyOt: boolean
    snapshot?: Snapshot
    projectSnapshot?: any
    awaitBufferedOps?: sinon.SinonStub
  }) {
    const setProjectSearchIsOpen = sinon.stub()
    const pathInFolder = sinon.stub().returns('main.tex')
    const findEntityByPath = sinon.stub().returns(null)

    const Providers: FC<PropsWithChildren> = ({ children }) => (
      <ProjectContext.Provider
        value={
          {
            projectId: 'project-1',
            projectSnapshot,
          } as any
        }
      >
        <SnapshotContext.Provider
          value={{ historyOt, snapshot } as any}
        >
          <EditorManagerContext.Provider
            value={
              {
                openDocs: { awaitBufferedOps },
                openDocWithId: sinon.stub(),
                openFileWithId: sinon.stub(),
              } as any
            }
          >
            <FileTreePathContext.Provider
              value={
                {
                  pathInFolder,
                  findEntityByPath,
                } as any
              }
            >
              <EditorOpenDocContext.Provider
                value={{ currentDocument: null } as any}
              >
                <UserSettingsContext.Provider
                  value={
                    {
                      userSettings: defaultSettings,
                      setUserSettings: sinon.stub(),
                    } as any
                  }
                >
                  <SplitTestContext.Provider
                    value={
                      {
                        splitTestVariants: {},
                        splitTestInfo: {},
                      } as any
                    }
                  >
                    <LayoutContext.Provider
                      value={
                        { setProjectSearchIsOpen } as any
                      }
                    >
                      <RailProvider>{children}</RailProvider>
                    </LayoutContext.Provider>
                  </SplitTestContext.Provider>
                </UserSettingsContext.Provider>
              </EditorOpenDocContext.Provider>
            </FileTreePathContext.Provider>
          </EditorManagerContext.Provider>
        </SnapshotContext.Provider>
      </ProjectContext.Provider>
    )

    render(
      <Providers>
        <FullProjectSearchUI />
      </Providers>
    )

    return {
      projectSnapshot,
      awaitBufferedOps,
      setProjectSearchIsOpen,
      pathInFolder,
    }
  }

  it('searches the live snapshot when history owns the files', async function () {
    const snapshot = Snapshot.fromRaw({
      files: {
        'main.tex': { content: 'a doc history has not been told about yet' },
      },
    })
    const projectSnapshot = makeProjectSnapshot()
    const awaitBufferedOps = sinon.stub().resolves()

    renderSearch({
      historyOt: true,
      snapshot,
      projectSnapshot,
      awaitBufferedOps,
    })

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), {
      target: { value: 'told' },
    })
    fireEvent.submit(screen.getByRole('search'))

    await screen.findByRole('button', { name: /main\.tex/ })
    expect(projectSnapshot.refresh).not.to.have.been.called
    expect(projectSnapshot.getDocPaths).not.to.have.been.called
    expect(awaitBufferedOps).not.to.have.been.called
  })

  it('uses and refreshes the project snapshot when history does not own the files', async function () {
    const projectSnapshot = makeProjectSnapshot()
    projectSnapshot.getDocContents.returns('server match')
    const awaitBufferedOps = sinon.stub().resolves()

    renderSearch({
      historyOt: false,
      projectSnapshot,
      awaitBufferedOps,
    })

    await waitFor(() => expect(projectSnapshot.refresh).to.have.been.calledOnce)

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), {
      target: { value: 'match' },
    })
    fireEvent.submit(screen.getByRole('search'))

    await screen.findByRole('button', { name: /main\.tex/ })
    expect(awaitBufferedOps).to.have.been.calledOnce
    expect(projectSnapshot.refresh).to.have.been.calledTwice
    expect(projectSnapshot.getDocPaths).to.have.been.called
  })

  it('disables searching while a history-owned snapshot is bootstrapping', function () {
    const projectSnapshot = makeProjectSnapshot()

    renderSearch({ historyOt: true, projectSnapshot })

    expect(
      (screen.getByRole('searchbox', { name: 'Search' }) as HTMLInputElement)
        .disabled
    ).to.equal(true)
    expect(
      (screen.getByRole('button', { name: 'Search' }) as HTMLButtonElement)
        .disabled
    ).to.equal(true)
    expect(projectSnapshot.refresh).not.to.have.been.called
  })
})
