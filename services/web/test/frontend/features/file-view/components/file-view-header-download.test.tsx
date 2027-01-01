import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'
import type { BinaryFile } from '@/features/file-view/types/binary-file'
import { debugConsole } from '@/utils/debugging'
import { textFile } from '../util/files'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-view/components/file-view-header.tsx'
  )
)
const projectPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/context/project-context.tsx')
)
const fileTreeDataPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/context/file-tree-data-context.tsx')
)
const snapshotPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/ide-react/context/snapshot-context.tsx'
  )
)
const fileTreePathPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-tree/contexts/file-tree-path.tsx'
  )
)
const blobStoredPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/ide-react/hooks/use-is-blob-stored.ts')
)
const networkStalledPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/ide-react/hooks/use-is-network-stalled.ts'
  )
)
const downloadPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/download-file.ts')
)
const toastImageButtonPath = require.resolve(
  path.join(
    process.cwd(),
    'modules/toast-image/frontend/js/components/toast-image-editor.tsx'
  )
)
const svgEditorButtonPath = require.resolve(
  path.join(
    process.cwd(),
    'modules/svgeditor/frontend/js/components/svg-editor-button.tsx'
  )
)
const refreshButtonPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-view/components/file-view-refresh-button.tsx'
  )
)

describe('FileViewHeader snapshot download', function () {
  const file = {
    id: 'frog.txt',
    name: 'frog.txt',
    hash: 'a'.repeat(40),
  } as BinaryFile
  const bytes = new Uint8Array([1, 2, 3])
  const serverUrl = `/project/project-id/blob/${file.hash}`

  let originalModules: Array<[string, any]>
  let liveFiles: { getFileBytes: sinon.SinonStub }
  let pathInFolder: sinon.SinonStub
  let isStored: boolean
  let networkStalled: boolean
  let downloadFileBytes: sinon.SinonStub
  let downloadFileFromUrl: sinon.SinonStub
  let debugError: sinon.SinonStub
  let FileViewHeader: any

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
    liveFiles = { getFileBytes: sinon.stub().resolves(bytes) }
    pathInFolder = sinon.stub().returns('frog.txt')
    isStored = false
    networkStalled = false
    downloadFileBytes = sinon.stub()
    downloadFileFromUrl = sinon.stub()
    debugError = sinon.stub(debugConsole, 'error')

    stub(projectPath, {
      useProjectContext: () => ({ projectId: 'project-id' }),
    })
    stub(fileTreeDataPath, {
      useFileTreeData: () => ({ fileTreeReadOnly: false }),
    })
    stub(snapshotPath, {
      useSnapshotContext: () => ({ historyOt: true, liveFiles }),
    })
    stub(fileTreePathPath, {
      useFileTreePathContext: () => ({ pathInFolder }),
    })
    stub(blobStoredPath, { default: () => isStored })
    stub(networkStalledPath, { default: () => networkStalled })
    stub(downloadPath, { downloadFileBytes, downloadFileFromUrl })
    stub(toastImageButtonPath, { default: () => null })
    stub(svgEditorButtonPath, { default: () => null })
    stub(refreshButtonPath, {
      default: () => <button>Refresh</button>,
    })
    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: FileViewHeader } = await import(
      '@/features/file-view/components/file-view-header'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    sinon.restore()
  })

  it('downloads bytes read from the snapshot', async function () {
    render(<FileViewHeader file={file} />)

    fireEvent.click(screen.getByRole('link', { name: 'Download' }))

    await waitFor(() => expect(downloadFileBytes).to.have.been.calledOnce)
    expect(downloadFileBytes.firstCall.args).to.deep.equal([bytes, 'frog.txt'])
    expect(downloadFileFromUrl).not.to.have.been.called
  })

  it('falls back to the server URL when snapshot bytes are unavailable', async function () {
    liveFiles.getFileBytes.resolves(null)
    render(<FileViewHeader file={file} />)

    fireEvent.click(screen.getByRole('link', { name: 'Download' }))

    await waitFor(() =>
      expect(downloadFileFromUrl).to.have.been.calledWith(serverUrl, 'frog.txt')
    )
    expect(downloadFileBytes).not.to.have.been.called
  })

  it('falls back to the server URL when the snapshot read fails', async function () {
    liveFiles.getFileBytes.rejects(new Error('read failed'))
    render(<FileViewHeader file={file} />)

    fireEvent.click(screen.getByRole('link', { name: 'Download' }))

    await waitFor(() =>
      expect(downloadFileFromUrl).to.have.been.calledWith(serverUrl, 'frog.txt')
    )
    expect(debugError).to.have.been.called
  })

  it('disables a network-dependent download during a stall', function () {
    networkStalled = true
    render(<FileViewHeader file={file} />)

    const button = screen.getByRole('link', {
      name: 'Download',
    }) as HTMLAnchorElement
    expect(button.getAttribute('aria-disabled')).to.equal('true')
    fireEvent.click(button)
    expect(downloadFileBytes).not.to.have.been.called
    expect(downloadFileFromUrl).not.to.have.been.called
  })

  it('allows a download when the blob is already stored during a stall', function () {
    isStored = true
    networkStalled = true
    render(<FileViewHeader file={file} />)

    const button = screen.getByRole('link', {
      name: 'Download',
    }) as HTMLAnchorElement
    expect(button.getAttribute('aria-disabled')).to.not.equal('true')
  })

  it('does not offer refresh for legacy agent linked files', function () {
    render(
      <FileViewHeader
        file={{ ...textFile, linkedFileData: { agent: 'legacy' } } as any}
      />
    )

    expect(screen.queryByRole('button', { name: 'Refresh' })).to.equal(null)
  })

  it('keeps refresh available for provider linked files', function () {
    render(<FileViewHeader file={textFile} />)

    expect(screen.getByRole('button', { name: 'Refresh' })).to.exist
  })
})
