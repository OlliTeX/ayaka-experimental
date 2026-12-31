import { expect } from 'chai'
import { FC, PropsWithChildren } from 'react'
import { renderHook } from '@testing-library/react'
import { File, Snapshot } from '@overleaf/editor-core'
import { useProjectFiles } from '@/features/ide-react/hooks/use-project-files'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { ProjectContext } from '@/shared/context/project-context'
import { EditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { ProjectFiles } from '@/infrastructure/project-snapshot'

describe('useProjectFiles', function () {
  function render(allLoaded: boolean) {
    const snapshot = new Snapshot()
    snapshot.addFile('main.tex', File.fromString('\\input{chapter}'))
    snapshot.addFile('chapter.tex', File.fromString('Chapter'))
    const liveFiles = new ProjectFiles(snapshot, {} as any)
    const historyOtDocs = { preloadDocs: async () => allLoaded }
    const wrapper: FC<PropsWithChildren> = ({ children }) => (
      <ProjectContext.Provider value={{ projectSnapshot: {} } as any}>
        <EditorManagerContext.Provider value={{ openDocs: {} } as any}>
          <SnapshotContext.Provider
            value={{ historyOt: true, liveFiles, historyOtDocs } as any}
          >
            {children}
          </SnapshotContext.Provider>
        </EditorManagerContext.Provider>
      </ProjectContext.Provider>
    )
    return renderHook(() => useProjectFiles(), { wrapper }).result.current
  }

  it('reads the live snapshot once every doc is loaded', async function () {
    const { files, refresh } = render(true)

    await refresh(new AbortController().signal)

    expect(files?.getDocPaths()).to.have.members(['main.tex', 'chapter.tex'])
  })

  it('refuses a read while a doc could not be loaded', async function () {
    const { refresh } = render(false)

    await expect(refresh(new AbortController().signal)).to.be.rejectedWith(
      'docs could not be loaded'
    )
  })
})
