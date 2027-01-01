import { createElement } from 'react'
import { render } from '@testing-library/react'
import { expect } from 'chai'
import { FileTreeDataContext } from '@/shared/context/file-tree-data-context'
import { useCurrentProjectFolders } from '@/features/source-editor/hooks/use-current-project-folders'
import {
  ROOT_FOLDER_NAME,
  filterFiles,
} from '@/features/source-editor/utils/file'

describe('useCurrentProjectFolders', function () {
  it('normalizes the mongo root and keeps root-child paths relative', function () {
    const fileTreeData = {
      _id: 'mongo-root',
      name: 'mongo-root',
      docs: [],
      fileRefs: [{ _id: 'ref-1', name: 'root.png' }],
      folders: [
        {
          _id: 'nested-id',
          name: 'nested',
          docs: [],
          fileRefs: [{ _id: 'nested-ref', name: 'nested.png' }],
          folders: [],
        },
      ],
    }
    let latest: ReturnType<typeof useCurrentProjectFolders> | undefined

    function Capture() {
      latest = useCurrentProjectFolders()
      return null
    }

    render(
      createElement(
        FileTreeDataContext.Provider,
        { value: { fileTreeData } as any },
        createElement(Capture)
      )
    )

    expect(latest!.rootFolder.name).to.equal(ROOT_FOLDER_NAME)
    expect(latest!.rootFile).to.include({
      path: '',
      name: ROOT_FOLDER_NAME,
    })
    expect(filterFiles(latest!.rootFolder)).to.deep.equal([
      { path: '', id: 'ref-1', name: 'root.png' },
      { path: 'nested/', id: 'nested-ref', name: 'nested.png' },
    ])
  })
})
