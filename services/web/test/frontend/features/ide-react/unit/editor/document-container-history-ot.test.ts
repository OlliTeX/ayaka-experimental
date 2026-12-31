import { expect } from 'chai'
import sinon from 'sinon'
import { File, Operation, Snapshot, TextOperation } from '@overleaf/editor-core'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import { HistoryOtDoc } from '@/features/ide-react/editor/history-ot-doc'
import { HistoryOtDocs } from '@/features/ide-react/editor/history-ot-docs'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import { Socket } from '@/features/ide-react/connection/types/socket'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'

const PROJECT_ID = 'project-1'
const PATHNAME = 'main.tex'

describe('DocumentContainer on a project in the history system', function () {
  let clock: sinon.SinonFakeTimers
  let snapshot: Snapshot
  let docs: HistoryOtDocs
  let submitted: Operation[][]
  let socket: { emit: sinon.SinonStub; on: sinon.SinonStub }
  let ideEmitter: { emit: sinon.SinonStub }
  let detachDoc: sinon.SinonStub
  let rekeyDoc: sinon.SinonStub
  let container: DocumentContainer

  function makeContainer() {
    socket = {
      socket: { connected: true },
      publicId: 'client-1',
      on: sinon.stub(),
      removeListener: sinon.stub(),
      emit: sinon.stub(),
    } as any
    ideEmitter = {
      on: sinon.stub(),
      off: sinon.stub(),
      emit: sinon.stub(),
    } as any
    detachDoc = sinon.stub()
    rekeyDoc = sinon.stub()
    return new DocumentContainer(
      PATHNAME,
      socket as unknown as Socket,
      new EditorWatchdogManager({ onTimeoutHandler: sinon.stub() }),
      ideEmitter as unknown as IdeEventEmitter,
      detachDoc,
      rekeyDoc,
      docs
    )
  }

  /** Join and settle the promise the open runs on. */
  async function join() {
    const joined = new Promise<void>((resolve, reject) => {
      container.join(error => (error ? reject(error) : resolve()))
    })
    await joined
  }

  function insertAtStart(text: string, length: number) {
    const operation = new TextOperation()
    operation.insert(text)
    operation.retain(length)
    return operation
  }

  beforeEach(function () {
    clock = sinon.useFakeTimers()
    window.metaAttributesCache.set('ol-project_id', PROJECT_ID)
    snapshot = new Snapshot()
    snapshot.addFile(PATHNAME, File.fromString('hello'))
    submitted = []
    docs = new HistoryOtDocs({
      getString: async () => '',
      getObject: async () => undefined as any,
    })
    docs.attach({
      snapshot,
      project: {
        submit: operations => {
          for (const operation of operations) {
            operation.applyTo(snapshot)
          }
          submitted.push(operations)
        },
        flush: () => {},
        getVersion: () => 3,
        hasUnsavedChanges: () => submitted.length > 0,
        getOutstandingSince: () => null,
        getPendingSince: () => null,
      },
    })
    container = makeContainer()
  })

  afterEach(function () {
    clock.restore()
  })

  it('opens the doc from the snapshot rather than joining it', async function () {
    await join()

    expect(container.doc).to.be.an.instanceOf(HistoryOtDoc)
    expect(container.getSnapshot()).to.equal('hello')
    expect(container.getType()).to.equal('history-ot')
    expect(container.isHistoryOT()).to.be.true
    expect(socket.emit).to.not.have.been.called
  })

  it('reports an edit so that the project recompiles', async function () {
    await join()
    const changed = sinon.stub()
    window.addEventListener('doc:changed', changed)

    try {
      container.historyOTShareDoc.submitOp([insertAtStart('say ', 5)])
      clock.tick(50)
    } finally {
      window.removeEventListener('doc:changed', changed)
    }

    expect(changed).to.have.been.calledOnce
    expect(ideEmitter.emit).to.have.been.calledWith('doc:changed', {
      doc_id: PATHNAME,
    })
  })

  it('leaves without a round trip and stops the doc following the project', async function () {
    await join()
    const doc = container.doc as HistoryOtDoc
    const receive = sinon.spy(doc, 'receiveRemoteOperations')

    await container.leaveAndCleanUpPromise()

    expect(socket.emit).to.not.have.been.called
    expect(detachDoc).to.have.been.calledWith(PATHNAME, container)
    docs.applyChange([Operation.removeFile('other.tex')], () => {})
    expect(receive).to.not.have.been.called
  })
})
