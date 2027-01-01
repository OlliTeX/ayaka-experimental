import { expect } from 'chai'
import { renderHook, waitFor } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'
import type { BinaryFile } from '@/features/file-view/types/binary-file'

const hookPath = path.join(
  process.cwd(),
  'frontend/js/features/file-view/hooks/use-file-blob-url.ts'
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
const debuggingPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/debugging.ts')
)

describe('useFileBlobUrl', function () {
  const file = {
    id: 'frog.jpg',
    name: 'frog.jpg',
    hash: 'a'.repeat(40),
  } as BinaryFile
  const serverUrl = `/project/project-id/blob/${file.hash}`

  let originalModules: Array<[string, any]>
  let historyOt: boolean
  let liveFiles: { getFileBytes: sinon.SinonStub }
  let pathInFolder: sinon.SinonStub
  let debugError: sinon.SinonStub
  let createObjectURL: sinon.SinonStub
  let revokeObjectURL: sinon.SinonStub
  let createObjectURLDescriptor: PropertyDescriptor | undefined
  let revokeObjectURLDescriptor: PropertyDescriptor | undefined
  let useFileBlobUrl: (file: BinaryFile) => string | undefined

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
    historyOt = true
    liveFiles = { getFileBytes: sinon.stub().resolves(new Uint8Array([1, 2, 3])) }
    pathInFolder = sinon.stub().returns('frog.jpg')
    debugError = sinon.stub()

    stub(projectPath, {
      useProjectContext: () => ({ projectId: 'project-id' }),
    })
    stub(snapshotPath, {
      useSnapshotContext: () => ({ historyOt, liveFiles }),
    })
    stub(fileTreePathPath, {
      useFileTreePathContext: () => ({ pathInFolder }),
    })
    stub(debuggingPath, { debugConsole: { error: debugError } })

    originalModules.push([hookPath, require.cache[hookPath]])
    delete require.cache[hookPath]
    ;({ default: useFileBlobUrl } = await import(
      '@/features/file-view/hooks/use-file-blob-url'
    ))

    createObjectURLDescriptor = Object.getOwnPropertyDescriptor(
      window.URL,
      'createObjectURL'
    )
    revokeObjectURLDescriptor = Object.getOwnPropertyDescriptor(
      window.URL,
      'revokeObjectURL'
    )
    createObjectURL = sinon.stub().returns('blob:frog')
    revokeObjectURL = sinon.stub()
    Object.defineProperty(window.URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    })
    Object.defineProperty(window.URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    })
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    for (const [key, descriptor] of [
      ['createObjectURL', createObjectURLDescriptor],
      ['revokeObjectURL', revokeObjectURLDescriptor],
    ] as const) {
      if (descriptor) Object.defineProperty(window.URL, key, descriptor)
      else delete (window.URL as any)[key]
    }
    sinon.restore()
  })

  it('uses the server URL when history does not own the file tree', function () {
    historyOt = false
    const { result } = renderHook(() => useFileBlobUrl(file))

    expect(result.current).to.equal(serverUrl)
    expect(liveFiles.getFileBytes).not.to.have.been.called
  })

  it('creates an object URL from live bytes and revokes it on unmount', async function () {
    const { result, unmount } = renderHook(() => useFileBlobUrl(file))

    expect(result.current).to.equal(undefined)
    await waitFor(() => expect(result.current).to.equal('blob:frog'))
    expect(createObjectURL).to.have.been.calledOnce

    unmount()
    expect(revokeObjectURL).to.have.been.calledWith('blob:frog')
  })

  it('falls back to the server URL when live bytes are unavailable', async function () {
    liveFiles.getFileBytes.resolves(null)
    const { result } = renderHook(() => useFileBlobUrl(file))

    await waitFor(() => expect(result.current).to.equal(serverUrl))
  })

  it('falls back to the server URL when the live read fails', async function () {
    liveFiles.getFileBytes.rejects(new Error('read failed'))
    const { result } = renderHook(() => useFileBlobUrl(file))

    await waitFor(() => expect(result.current).to.equal(serverUrl))
    expect(debugError).to.have.been.called
  })
})
