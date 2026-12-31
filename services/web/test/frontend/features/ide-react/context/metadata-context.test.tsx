import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { act, render } from '@testing-library/react'
import { FC } from 'react'
import { SocketIOMock } from '@/ide/connection/SocketIoShim'
import type { Socket } from '@/features/ide-react/connection/types/socket'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'
import { OpenDocuments } from '@/features/ide-react/editor/open-documents'
import { ProjectSnapshot } from '@/infrastructure/project-snapshot'
import { MetadataProvider } from '@/features/ide-react/context/metadata-context'
import { setupWorkerListener } from '@/features/ide-react/util/extract-metadata-from-snapshot'
import { EditorProviders, PROJECT_ID } from '../../../helpers/editor-providers'

let eventEmitter: IdeEventEmitter

const Capture: FC = () => {
  eventEmitter = useIdeReactContext().eventEmitter
  return null
}

class FakeWorker {
  private listeners = new Map<string, Set<(event: any) => void>>()

  addEventListener(type: string, listener: (event: any) => void) {
    const listeners = this.listeners.get(type) ?? new Set()
    listeners.add(listener)
    this.listeners.set(type, listeners)
  }

  postMessage(message: any) {
    if (message.type !== 'extract') return
    Promise.resolve().then(() => {
      for (const listener of this.listeners.get('message') ?? []) {
        listener({
          data: {
            id: message.id,
            type: 'result',
            result: { labels: [], packages: {}, packageNames: [] },
          },
        })
      }
    })
  }

  terminate() {}
}

describe('<MetadataProvider />', function () {
  let clock: sinon.SinonFakeTimers
  let socket: SocketIOMock
  let socketEmit: sinon.SinonSpy
  let unsavedChanges: boolean
  let workerCount: number
  let originalAbortSignal: typeof AbortSignal
  let originalWorkerModule: any

  before(async function () {
    // The dynamic import is part of the production path; preload it before
    // installing fake timers so the test controls only extraction scheduling.
    await import(
      '@/features/source-editor/languages/latex/completions/data/package-mapping.mjs'
    )
  })

  beforeEach(function () {
    originalAbortSignal = globalThis.AbortSignal
    globalThis.AbortSignal = window.AbortSignal
    fetchMock.post('express:/project/:projectId/compile', {
      status: 'success',
      outputFiles: [],
    })
    clock = sinon.useFakeTimers()
    socket = new SocketIOMock()
    socketEmit = sinon.spy(socket as any, 'emit')
    unsavedChanges = false
    workerCount = 0
    sinon.stub(OpenDocuments.prototype, 'hasUnsavedChanges').callsFake(
      () => unsavedChanges
    )
    sinon.stub(ProjectSnapshot.prototype, 'refresh').resolves()

    const workerModulePath = require.resolve(
      '../../../../../frontend/js/features/ide-react/util/create-metadata-worker.ts'
    )
    originalWorkerModule = require.cache[workerModulePath]
    require.cache[workerModulePath] = {
      id: workerModulePath,
      filename: workerModulePath,
      loaded: true,
      exports: {
        __esModule: true,
        createMetadataWorker: () => {
          workerCount++
          const worker = new FakeWorker()
          setupWorkerListener(worker as any)
          return worker
        },
      },
    } as any
  })

  afterEach(function () {
    const workerModulePath = require.resolve(
      '../../../../../frontend/js/features/ide-react/util/create-metadata-worker.ts'
    )
    if (originalWorkerModule) {
      require.cache[workerModulePath] = originalWorkerModule
    } else {
      delete require.cache[workerModulePath]
    }
    globalThis.AbortSignal = originalAbortSignal
    fetchMock.removeRoutes().clearHistory()
    sinon.restore()
    clock.restore()
  })

  function mount({ projectJoined = true } = {}) {
    return render(
      <EditorProviders
        projectId={PROJECT_ID}
        socket={socket as any as Socket}
        projectJoined={projectJoined}
        providers={{ MetadataProvider }}
      >
        <Capture />
      </EditorProviders>
    )
  }

  async function settle() {
    for (let i = 0; i < 8; i++) {
      await act(async () => {
        clock.tick(0)
        await Promise.resolve()
      })
    }
  }

  async function mountAndExtract() {
    const view = mount()
    await settle()
    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledOnce
    return view
  }

  function editMetadata() {
    window.dispatchEvent(new CustomEvent('editor:metadata-outdated'))
  }

  it('starts a worker for an extraction once the project is joined', async function () {
    mount({ projectJoined: false })
    await settle()
    expect(workerCount).to.equal(0)
    expect(ProjectSnapshot.prototype.refresh).not.to.have.been.called

    await act(async () => {
      eventEmitter.emit('project:joined', {
        project: { _id: PROJECT_ID } as any,
        permissionsLevel: 'owner',
      })
    })
    await settle()

    expect(workerCount).to.equal(1)
    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledOnce
  })

  it('extracts again after an edit', async function () {
    await mountAndExtract()
    editMetadata()
    await act(async () => {
      clock.tick(2000)
    })
    await settle()

    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledTwice
  })

  it('extracts again when an older web server reports a change', async function () {
    await mountAndExtract()
    socket.emitToClient('broadcastDocMeta', {
      docId: 'doc-id',
      meta: { labels: [], packages: {}, packageNames: [] },
    })
    await act(async () => {
      clock.tick(2000)
    })
    await settle()

    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledTwice
  })

  it('extracts for another client but not for the sender', async function () {
    await mountAndExtract()
    ;(socket as any).publicId = 'self'

    socket.emitToClient('metadata:updated', 'self')
    await act(async () => {
      clock.tick(2000)
    })
    await settle()
    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledOnce

    socket.emitToClient('metadata:updated', 'another-client')
    await act(async () => {
      clock.tick(2000)
    })
    await settle()
    expect(ProjectSnapshot.prototype.refresh).to.have.been.calledTwice
  })

  it('starts no extraction once unmounted while one is due', async function () {
    const view = await mountAndExtract()
    editMetadata()
    view.unmount()
    ;(OpenDocuments.prototype.hasUnsavedChanges as sinon.SinonStub).resetHistory()
    await act(async () => {
      clock.tick(2000)
    })
    await settle()

    expect(OpenDocuments.prototype.hasUnsavedChanges).not.to.have.been.called
  })

  it('tells other clients about an edit once it is saved', async function () {
    await mountAndExtract()
    unsavedChanges = true
    editMetadata()
    await act(async () => {
      clock.tick(2000)
    })
    await settle()

    expect(socketEmit).not.to.have.been.calledWith('broadcastMetadataUpdated')

    unsavedChanges = false
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('doc:saved', { detail: { id: 'doc-id' } })
      )
    })
    await settle()

    expect(socketEmit).to.have.been.calledWith('broadcastMetadataUpdated')
  })
})
