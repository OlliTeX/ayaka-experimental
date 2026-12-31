import { FC, useMemo, useState } from 'react'
import { act, render } from '@testing-library/react'
import { expect } from 'chai'
import { File, Snapshot } from '@overleaf/editor-core'
import {
  SnapshotContext,
  StubSnapshotUtils,
} from '@/features/ide-react/context/snapshot-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { EditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { ProjectContext } from '@/shared/context/project-context'
import type { PermissionsLevel } from '@/features/ide-react/types/permissions'

const PROJECT_ID = '65b9d7fb2a1b2c3d4e5f6a70'

function snapshotWith(...pathnames: string[]) {
  const snapshot = new Snapshot()
  for (const pathname of pathnames) {
    snapshot.addFile(pathname, File.fromHash('a'.repeat(40)))
  }
  return snapshot
}

// The folders that exist only here, as the provider gives them for a project
// that has none: the tree is built from the snapshot alone. One array, as the
// provider keeps it, so a new one never rebuilds the tree by itself.
const NO_LOCAL_FOLDERS: string[] = []

const mongoRootFolder = [
  {
    _id: 'root-folder-id',
    name: 'rootFolder',
    docs: [{ _id: 'doc-id', name: 'mongo.tex' }],
    folders: [],
    fileRefs: [],
  },
]

// CE intentionally has no snapshotUtils module. Supply the small conversion
// needed by this provider test without changing the production stub.
StubSnapshotUtils.createFolder = (id, name) => ({
  _id: id,
  name,
  docs: [],
  folders: [],
  fileRefs: [],
})
StubSnapshotUtils.buildFileTree = snapshot => {
  const root = StubSnapshotUtils.createFolder('rootFolder', '')
  for (const pathname of snapshot.getFilePathnames()) {
    root.docs.push({ _id: pathname, name: pathname } as any)
  }
  return root
}

let FileTreeDataProvider: any
let useFileTreeData: any

before(async function () {
  ;({ FileTreeDataProvider, useFileTreeData } = await import(
    '@/shared/context/file-tree-data-context'
  ))
})

describe('FileTreeDataProvider', function () {
  type HarnessOptions = {
    snapshot?: Snapshot
    fileTreeFromHistory?: boolean
    historyOt?: boolean
    permissionsLevel?: PermissionsLevel
  }

  function renderFileTreeData({
    snapshot,
    fileTreeFromHistory = true,
    historyOt = true,
    permissionsLevel = 'owner',
  }: HarnessOptions) {
    let latest: ReturnType<typeof useFileTreeData> | undefined
    let bumpRevision: () => void = () => {}
    let bumpVersion: () => void = () => {}

    const Capture: FC = () => {
      latest = useFileTreeData()
      return null
    }

    const Harness: FC = () => {
      const [snapshotRevision, setSnapshotRevision] = useState(0)
      bumpRevision = () => setSnapshotRevision(revision => revision + 1)
      const [snapshotVersion, setSnapshotVersion] = useState(3)
      bumpVersion = () => setSnapshotVersion(version => version + 1)
      const snapshotValue = useMemo(
        () =>
          ({
            snapshot,
            snapshotVersion,
            snapshotRevision,
            snapshotLoadingState: '',
            fileTreeFromHistory,
            setFileTreeFromHistory: () => {},
            historyOt,
            applyHistoryOtChange: () => {},
            localFolders: NO_LOCAL_FOLDERS,
          }) as any,
        [snapshotRevision, snapshotVersion]
      )
      return (
        <IdeReactContext.Provider value={{ permissionsLevel } as any}>
          <ProjectContext.Provider
            value={
              {
                projectId: PROJECT_ID,
                project: { _id: PROJECT_ID, rootFolder: mongoRootFolder },
              } as any
            }
          >
            <EditorOpenDocContext.Provider
              value={
                { currentDocumentId: null, setOpenDocName: () => {} } as any
              }
            >
              <SnapshotContext.Provider value={snapshotValue}>
                <FileTreeDataProvider>
                  <Capture />
                </FileTreeDataProvider>
              </SnapshotContext.Provider>
            </EditorOpenDocContext.Provider>
          </ProjectContext.Provider>
        </IdeReactContext.Provider>
      )
    }

    render(<Harness />)

    return {
      get: () => latest!,
      bumpRevision: () => act(() => bumpRevision()),
      bumpVersion: () => act(() => bumpVersion()),
    }
  }

  /** The names in the tree, whichever kind of entity they came in as. */
  function names(harness: { get: () => ReturnType<typeof useFileTreeData> }) {
    const { fileTreeData } = harness.get()
    return [...fileTreeData.docs, ...fileTreeData.fileRefs]
      .map(entity => entity.name)
      .sort()
  }

  describe('a tree from history', function () {
    it('rebuilds when the snapshot is mutated in place', function () {
      const snapshot = snapshotWith('main.tex')
      const harness = renderFileTreeData({ snapshot })
      expect(names(harness)).to.deep.equal(['main.tex'])

      // As applying an operation does: the same object, with different contents and
      // the same version, so only the revision says anything happened.
      snapshot.addFile('added.tex', File.fromHash('b'.repeat(40)))
      harness.bumpRevision()

      expect(names(harness)).to.deep.equal(['added.tex', 'main.tex'])
    })

    it('rebuilds when a poll mutates the snapshot in place', function () {
      const snapshot = snapshotWith('main.tex')
      const harness = renderFileTreeData({ snapshot, historyOt: false })
      expect(names(harness)).to.deep.equal(['main.tex'])

      // As a poll without history-OT does: the same object, with different
      // contents, and only the version moves.
      snapshot.addFile('added.tex', File.fromHash('b'.repeat(40)))
      harness.bumpVersion()

      expect(names(harness)).to.deep.equal(['added.tex', 'main.tex'])
      expect(harness.get().fileCount).to.include({ value: 2 })
    })

    it('is writable when history-OT can write it back', function () {
      const harness = renderFileTreeData({ snapshot: snapshotWith('main.tex') })
      expect(harness.get().fileTreeReadOnly).to.be.false
    })

    it('is read-only until the snapshot has loaded', function () {
      // A change is expressed as operations on the snapshot, so there is nothing to
      // build one against until it arrives.
      const harness = renderFileTreeData({ snapshot: undefined })

      expect(harness.get().fileTreeReadOnly).to.be.true
    })

    it('is read-only without history-OT', function () {
      const harness = renderFileTreeData({
        snapshot: snapshotWith('main.tex'),
        historyOt: false,
      })
      expect(harness.get().fileTreeReadOnly).to.be.true
    })

    it('is read-only for a read-only collaborator', function () {
      const harness = renderFileTreeData({
        snapshot: snapshotWith('main.tex'),
        permissionsLevel: 'readOnly',
      })
      expect(harness.get().fileTreeReadOnly).to.be.true
    })
  })

  describe('a tree from mongo', function () {
    it('uses the project root folder', function () {
      const harness = renderFileTreeData({ fileTreeFromHistory: false })
      expect(names(harness)).to.deep.equal(['mongo.tex'])
      expect(harness.get().fileTreeReadOnly).to.be.false
    })
  })
})
