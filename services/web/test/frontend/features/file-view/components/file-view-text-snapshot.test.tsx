import { expect } from 'chai'
import { render, screen, waitFor } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import path from 'node:path'
import sinon from 'sinon'
import type { BinaryFile } from '@/features/file-view/types/binary-file'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-view/components/file-view-text.tsx'
  )
)
const projectPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/context/project-context.tsx')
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
const themePath = require.resolve(
  path.join(process.cwd(), 'frontend/js/shared/hooks/use-active-editor-theme.tsx')
)
const debuggingPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/debugging.ts')
)

const MAX_FILE_SIZE = 2 * 1024 * 1024

describe('FileViewText snapshot loading', function () {
  const file = {
    id: 'frog.txt',
    name: 'frog.txt',
    hash: 'a'.repeat(40),
  } as BinaryFile

  let originalModules: Array<[string, any]>
  let liveFiles: {
    getFileText: sinon.SinonStub
    getFileByteLength: sinon.SinonStub
  }
  let pathInFolder: sinon.SinonStub
  let isDark: boolean
  let debugError: sinon.SinonStub
  let onLoad: sinon.SinonStub
  let onError: sinon.SinonStub
  let FileViewText: any

  function stub(modulePath: string, exports: Record<string, unknown>) {
    originalModules.push([modulePath, require.cache[modulePath]])
    require.cache[modulePath] = {
      id: modulePath,
      filename: modulePath,
      loaded: true,
      exports: { __esModule: true, ...exports },
    } as any
  }

  function mockServerResponse() {
    fetchMock.head('express:/project/:project_id/blob/:hash', {
      status: 201,
      headers: { 'Content-Length': '10' },
    })
    fetchMock.get('express:/project/:project_id/blob/:hash', 'server text')
  }

  beforeEach(async function () {
    originalModules = []
    fetchMock.removeRoutes().clearHistory()
    liveFiles = {
      getFileText: sinon.stub().resolves('snapshot text'),
      getFileByteLength: sinon.stub().returns(10),
    }
    pathInFolder = sinon.stub().returns('frog.txt')
    isDark = true
    debugError = sinon.stub()
    onLoad = sinon.stub()
    onError = sinon.stub()

    stub(projectPath, {
      useProjectContext: () => ({ projectId: 'project-id' }),
    })
    stub(snapshotPath, {
      useSnapshotContext: () => ({ historyOt: true, liveFiles }),
    })
    stub(fileTreePathPath, {
      useFileTreePathContext: () => ({ pathInFolder }),
    })
    stub(themePath, { useIsActiveEditorThemeDark: () => isDark })
    stub(debuggingPath, { debugConsole: { error: debugError } })

    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: FileViewText } = await import(
      '@/features/file-view/components/file-view-text'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    fetchMock.removeRoutes().clearHistory()
    sinon.restore()
  })

  it('reads snapshot content and applies the dark preview class', async function () {
    const { container } = render(
      <FileViewText file={file} onLoad={onLoad} onError={onError} />
    )

    await screen.findByText('snapshot text')
    expect(liveFiles.getFileText).to.have.been.calledWith('frog.txt', {
      maxSize: MAX_FILE_SIZE,
    })
    expect(onLoad).to.have.been.calledOnce
    expect(container.querySelector('.text-preview-dark')).not.to.equal(null)
    expect(fetchMock.callHistory.calls()).to.have.length(0)
  })

  it('truncates large snapshot content and shows the continuation marker', async function () {
    liveFiles.getFileText.resolves('first line\nsecond line')
    liveFiles.getFileByteLength.returns(MAX_FILE_SIZE + 1)

    render(<FileViewText file={file} onLoad={onLoad} onError={onError} />)

    await screen.findByText('first line')
    expect(screen.getByText('...')).to.exist
    expect(screen.queryByText('second line')).to.equal(null)
  })

  it('falls back to the server when snapshot content is unavailable', async function () {
    liveFiles.getFileText.resolves(null)
    mockServerResponse()

    render(<FileViewText file={file} onLoad={onLoad} onError={onError} />)

    await screen.findByText('server text')
    await waitFor(() => expect(onLoad).to.have.been.calledOnce)
  })

  it('falls back to the server when the snapshot read rejects', async function () {
    liveFiles.getFileText.rejects(new Error('read failed'))
    mockServerResponse()

    render(<FileViewText file={file} onLoad={onLoad} onError={onError} />)

    await screen.findByText('server text')
    expect(debugError).to.have.been.calledWith(
      'Error reading file contents from the snapshot',
      sinon.match.instanceOf(Error)
    )
  })
})
