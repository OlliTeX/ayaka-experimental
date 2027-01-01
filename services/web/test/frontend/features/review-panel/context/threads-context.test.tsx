import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { render, screen, waitFor } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Snapshot } from '@overleaf/editor-core'
import { ThreadsProvider } from '@/features/review-panel/context/threads-context'
import {
  useThreadsActionsContext,
  useThreadsContext,
  useThreadsStatus,
} from '@/features/review-panel/context/threads-context'
import { EditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { CodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { EditorSessionContext } from '@/features/ide-react/context/editor-session-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { PermissionsContext } from '@/features/ide-react/context/permissions-context'
import { ConnectionContext } from '@/features/ide-react/context/connection-context'
import { ProjectContext } from '@/shared/context/project-context'
import { UserContext } from '@/shared/context/user-context'
import { EditorContext } from '@/shared/context/editor-context'
import { SocketIOMock } from '@/ide/connection/SocketIoShim'
import { createIdeEventEmitter } from '@/features/ide-react/create-ide-event-emitter'
import { tabEditorSession } from '@/features/ide-react/editor/history-ot-client-id'
import { GlobalAlertsProvider } from '@/features/ide-react/context/global-alerts-context'

const PROJECT_ID = 'project-1'
const THREAD = 'aaaaaaaaaaaaaaaaaaaaaaaa'
const CHAT_MESSAGE = 'bbbbbbbbbbbbbbbbbbbbbbbb'
const QUEUED_MESSAGE = 'cccccccccccccccccccccccc'
const THREADS_URL = 'express:/project/:projectId/threads'
const SEND_URL =
  'express:/project/:projectId/thread/:threadId/messages'

describe('ThreadsProvider history/outbox integration', function () {
  let view: EditorView
  let parent: HTMLDivElement

  beforeEach(function () {
    window.metaAttributesCache.set('ol-otMigrationStage', 11)
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: '' }),
    })
  })

  afterEach(function () {
    view.destroy()
    parent.remove()
    fetchMock.removeRoutes().clearHistory()
    sinon.restore()
  })

  it('shows chat threads with queued messages and routes own-message deletion through the outbox', async function () {
    const user = {
      id: 'user-1',
      email: 'user@example.com',
      first_name: 'Test',
    }
    const initialThreads = {
      [THREAD]: {
        messages: [
          {
            id: CHAT_MESSAGE,
            content: 'from chat',
            timestamp: 0,
            user,
          },
        ],
        resolved: false,
      },
    }
    const queued = {
      id: QUEUED_MESSAGE,
      threadId: THREAD,
      content: 'queued locally',
      createdAt: 1,
    }
    const dropped = {
      id: 'dddddddddddddddddddddddd',
      threadId: THREAD,
      content: 'keep me',
      createdAt: 0,
      refused: true,
    }
    const outbox = {
      list: sinon.stub().resolves([dropped, queued]),
      add: sinon.stub().resolves(),
      edit: sinon.stub().resolves(true),
      remove: sinon.stub().resolves(true),
      removeThread: sinon.stub().resolves(),
      settle: sinon.stub().resolves('more'),
      offer: sinon.stub().resolves(true),
      refuse: sinon.stub().resolves(),
      forget: sinon.stub().resolves(),
      forgetRefused: sinon.stub().resolves(),
    }
    const threadCache = {
      read: sinon.stub().resolves(initialThreads),
      keep: sinon.stub().resolves(),
    }
    const session = {
      ...tabEditorSession(PROJECT_ID),
      threads: threadCache,
      outbox,
    } as any
    const currentDocument = {
      doc_id: 'doc-1',
      isHistoryOT: () => true,
      historyOTShareDoc: {
        snapshot: new Snapshot(),
        submitOp: sinon.spy(),
      },
      submitOp: sinon.spy(),
      flush: sinon.spy(),
    }
    let threads: ReturnType<typeof useThreadsContext> | undefined
    let actions: ReturnType<typeof useThreadsActionsContext> | undefined
    let status: ReturnType<typeof useThreadsStatus> | undefined
    const Capture = () => {
      threads = useThreadsContext()
      actions = useThreadsActionsContext()
      status = useThreadsStatus()
      return null
    }

    fetchMock.get(THREADS_URL, initialThreads)
    // Keep the queued message in the outbox while the provider is rendered.
    fetchMock.post(SEND_URL, new Promise(() => {}))

    render(
      <ProjectContext.Provider
        value={
          {
            projectId: PROJECT_ID,
            project: { _id: PROJECT_ID },
            features: { trackChangesVisible: true },
          } as any
        }
      >
        <UserContext.Provider value={user as any}>
          <PermissionsContext.Provider
            value={{ resolveAllComments: true } as any}
          >
            <SnapshotContext.Provider
              value={{ applyHistoryOtChange: sinon.spy() } as any}
            >
              <ConnectionContext.Provider
                value={{ socket: new SocketIOMock(), isConnected: true } as any}
              >
                <EditorOpenDocContext.Provider
                  value={{ currentDocument } as any}
                >
                  <CodeMirrorViewContext.Provider value={view}>
                    <EditorSessionContext.Provider value={session}>
                      <IdeReactContext.Provider
                        value={{ eventEmitter: createIdeEventEmitter() } as any}
                      >
                        <EditorContext.Provider
                          value={{ isRestrictedTokenMember: false } as any}
                        >
                          <GlobalAlertsProvider>
                            <ThreadsProvider>
                              <Capture />
                            </ThreadsProvider>
                          </GlobalAlertsProvider>
                        </EditorContext.Provider>
                      </IdeReactContext.Provider>
                    </EditorSessionContext.Provider>
                  </CodeMirrorViewContext.Provider>
                </EditorOpenDocContext.Provider>
              </ConnectionContext.Provider>
            </SnapshotContext.Provider>
          </PermissionsContext.Provider>
        </UserContext.Provider>
      </ProjectContext.Provider>
    )

    await waitFor(() => {
      expect(
        threads?.[THREAD]?.messages.map(message => message.content)
      ).to.deep.equal(['from chat', 'queued locally'])
    })
    expect(status!.loadFailed).to.equal(false)
    expect(status!.sendFailed).to.equal(false)
    expect(await screen.findByText('keep me')).to.exist
    expect(
      screen.getByText(/These comments couldn’t be sent/)
    ).to.exist

    await actions!.deleteOwnMessage(THREAD, CHAT_MESSAGE)
    expect(outbox.remove.firstCall.args[0]).to.include({
      id: CHAT_MESSAGE,
      threadId: THREAD,
      ownMessage: true,
    })
  })
})
