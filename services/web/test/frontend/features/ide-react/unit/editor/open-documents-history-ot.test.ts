import { expect } from 'chai'
import sinon from 'sinon'
import { File, Operation, Snapshot } from '@overleaf/editor-core'
import { OpenDocuments } from '@/features/ide-react/editor/open-documents'
import {
  HistoryOtDocs,
  PROJECT_SAVED_EVENT,
} from '@/features/ide-react/editor/history-ot-docs'
import EditorWatchdogManager from '@/features/ide-react/connection/editor-watchdog-manager'
import { Socket } from '@/features/ide-react/connection/types/socket'
import { IdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'

/**
 * The operations waiting to reach history are the project client's, not a
 * doc's, and between closing one doc and opening the next (`leaveAndCleanUp`)
 * the editor holds none. Questions about unsaved work go to the project.
 */
describe('OpenDocuments on a project in the history system', function () {
  let snapshot: Snapshot
  let docs: HistoryOtDocs
  let openDocs: OpenDocuments
  let unsavedChanges: boolean
  let flushed: number

  beforeEach(function () {
    snapshot = new Snapshot()
    snapshot.addFile('main.tex', File.fromString('hello'))
    unsavedChanges = false
    flushed = 0
    docs = new HistoryOtDocs({
      getString: async () => '',
      getObject: async () => undefined as any,
    })
    docs.attach({
      snapshot,
      project: {
        submit: (operations: Operation[]) => {
          for (const operation of operations) {
            operation.applyTo(snapshot)
          }
        },
        flush: () => {
          flushed += 1
        },
        getVersion: () => 1,
        hasUnsavedChanges: () => unsavedChanges,
        getOutstandingSince: () => null,
        getPendingSince: () => null,
      },
    })
    openDocs = new OpenDocuments(
      { on: sinon.stub(), removeListener: sinon.stub() } as unknown as Socket,
      new EditorWatchdogManager({ onTimeoutHandler: sinon.stub() }),
      { on: sinon.stub(), emit: sinon.stub() } as unknown as IdeEventEmitter,
      docs
    )
  })

  it('reports work the client is holding with no doc open', function () {
    // Nothing has been opened, so there is no doc to hold anything. The client holds
    // it, and a caller asking whether the editor has unsaved work is asking about that.
    unsavedChanges = true

    expect(openDocs.hasUnsavedChanges()).to.be.true
  })

  it('reports nothing once the client has let go of it', function () {
    expect(openDocs.hasUnsavedChanges()).to.be.false
  })

  it('flushes the client with no doc open to flush it through', function () {
    openDocs.flushAll()

    expect(flushed).to.equal(1)
  })

  describe('waiting for the work to reach history', function () {
    it('waits, having flushed, rather than reporting nothing to wait for', async function () {
      // What a compile does before it runs. Answering that there is nothing outstanding
      // would have it compile the version history holds instead of the one the user is
      // looking at, and never sending the work would leave it that way.
      unsavedChanges = true
      const controller = new AbortController()

      const waiting = openDocs.awaitBufferedOps(controller.signal)
      let settled = false
      void waiting.then(() => {
        settled = true
      })
      await Promise.resolve()

      expect(flushed, 'sent what the client was holding').to.equal(1)
      expect(settled, 'still waiting for it to land').to.be.false

      unsavedChanges = false
      window.dispatchEvent(new CustomEvent(PROJECT_SAVED_EVENT))
      await waiting

      expect(settled).to.be.true
      controller.abort()
    })

    it('goes on waiting while the client is still holding work', async function () {
      unsavedChanges = true
      const controller = new AbortController()
      const waiting = openDocs.awaitBufferedOps(controller.signal)
      let settled = false
      void waiting.then(() => {
        settled = true
      })

      // Announced, but there is more: the client took another change while the first
      // was in flight, and the compile has to wait for that too.
      window.dispatchEvent(new CustomEvent(PROJECT_SAVED_EVENT))
      await Promise.resolve()

      expect(settled).to.be.false

      controller.abort()
      await waiting
    })

    it('returns at once when the client is holding nothing', async function () {
      const controller = new AbortController()

      await openDocs.awaitBufferedOps(controller.signal)

      expect(flushed, 'nothing to send').to.equal(0)
    })
  })
})
