import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import path from 'node:path'
import sinon from 'sinon'
import type { BinaryFile } from '@/features/file-view/types/binary-file'

const componentPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/file-view/components/file-view-refresh-button.tsx'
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
const referencesPath = require.resolve(
  path.join(
    process.cwd(),
    'frontend/js/features/ide-react/context/references-context.tsx'
  )
)
const syncMutationPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/features/file-tree/util/sync-mutation.ts')
)
const fetchJsonPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/infrastructure/fetch-json.ts')
)
const eventTrackingPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/infrastructure/event-tracking.ts')
)
const clientIdPath = require.resolve(
  path.join(process.cwd(), 'frontend/js/utils/client-id.ts')
)

describe('FileViewRefreshButton history routing', function () {
  const file = {
    id: 'frog.txt',
    name: 'frog.txt',
    hash: 'a'.repeat(40),
  } as BinaryFile

  let originalModules: Array<[string, any]>
  let historyOt: boolean
  let syncRefresh: sinon.SinonStub
  let postJSON: sinon.SinonStub
  let sendMB: sinon.SinonStub
  let indexAllReferences: sinon.SinonStub
  let setRefreshError: sinon.SinonStub
  let originalExpectingName: unknown
  let FileViewRefreshButton: any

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
    syncRefresh = sinon.stub().resolves({ path: 'frog.txt' })
    postJSON = sinon.stub().resolves({})
    sendMB = sinon.stub()
    indexAllReferences = sinon.stub()
    setRefreshError = sinon.stub()
    originalExpectingName =
      window.expectingLinkedFileRefreshedSocketFor

    stub(projectPath, {
      useProjectContext: () => ({ projectId: 'project-id' }),
    })
    stub(snapshotPath, {
      useSnapshotContext: () => ({ historyOt, snapshotVersion: 7 }),
    })
    stub(referencesPath, {
      useReferencesContext: () => ({ indexAllReferences }),
    })
    stub(syncMutationPath, { syncRefreshLinkedFileByPath: syncRefresh })
    stub(fetchJsonPath, { postJSON })
    stub(eventTrackingPath, { sendMB })
    stub(clientIdPath, { default: { get: () => 'client-id' } })

    originalModules.push([componentPath, require.cache[componentPath]])
    delete require.cache[componentPath]
    ;({ default: FileViewRefreshButton } = await import(
      '@/features/file-view/components/file-view-refresh-button'
    ))
  })

  afterEach(function () {
    for (const [modulePath, original] of originalModules.reverse()) {
      if (original) require.cache[modulePath] = original
      else delete require.cache[modulePath]
    }
    window.expectingLinkedFileRefreshedSocketFor = originalExpectingName as any
    sinon.restore()
  })

  it('uses the history-owned refresh endpoint and snapshot version', async function () {
    render(
      <FileViewRefreshButton file={file} setRefreshError={setRefreshError} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => expect(syncRefresh).to.have.been.calledOnce)
    expect(syncRefresh.firstCall.args).to.deep.equal([
      'project-id',
      'frog.txt',
      7,
      { shouldReindexReferences: false, clientId: 'client-id' },
    ])
    expect(postJSON).not.to.have.been.called
    expect(sendMB).to.have.been.calledWith('refresh-linked-file')
  })

  it('keeps the legacy endpoint when history does not own the file tree', async function () {
    historyOt = false
    render(
      <FileViewRefreshButton file={file} setRefreshError={setRefreshError} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() => expect(postJSON).to.have.been.calledOnce)
    expect(postJSON.firstCall.args[0]).to.equal(
      '/project/project-id/linked_file/frog.txt/refresh'
    )
    expect(syncRefresh).not.to.have.been.called
    expect(window.expectingLinkedFileRefreshedSocketFor).to.equal('frog.txt')
  })

  it('propagates history refresh errors', async function () {
    syncRefresh.rejects({ data: { message: 'refresh failed' } })
    render(
      <FileViewRefreshButton file={file} setRefreshError={setRefreshError} />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    await waitFor(() =>
      expect(setRefreshError).to.have.been.calledWith('refresh failed')
    )
  })
})
