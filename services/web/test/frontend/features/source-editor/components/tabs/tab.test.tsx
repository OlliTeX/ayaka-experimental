import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import sinon from 'sinon'
import { Tab } from '@/features/source-editor/components/tabs/tab'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { EditorSessionContext } from '@/features/ide-react/context/editor-session-context'
import { SplitTestContext } from '@/shared/context/split-test-context'
import { UnsavedDocsContext } from '@/features/ide-react/context/unsaved-docs-context'
import { IdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { ConnectionContext } from '@/features/ide-react/context/connection-context'

function renderTab({
  historyOt = false,
  savingStalled = false,
}: {
  historyOt?: boolean
  savingStalled?: boolean
} = {}) {
  const openTab = sinon.spy()
  const closeTab = sinon.spy()
  const tab = {
    id: 'main.tex',
    name: 'main.tex',
    displayPath: 'main.tex',
    lifetime: 'permanent',
    isLinkedFile: false,
  } as any
  const session = {
    blobs: {
      isStored: () => false,
      onStoredChanged: () => () => {},
    },
  } as any
  const snapshotContext = {
    historyOt,
    historyOtDocs: { hasContentFor: () => true },
    snapshot: { getFile: () => undefined },
  } as any

  render(
    <SnapshotContext.Provider value={snapshotContext}>
      <EditorSessionContext.Provider value={session}>
        <SplitTestContext.Provider
          value={
            {
              splitTestVariants: {
                'intermittent-connection-improvements': 'enabled',
              },
              splitTestInfo: {},
            } as any
          }
        >
          <UnsavedDocsContext.Provider
            value={{ isSavingStalled: savingStalled } as any}
          >
            <IdeReactContext.Provider value={{ outOfSync: false } as any}>
              <ConnectionContext.Provider
                value={
                  {
                    isConnected: true,
                    connectionState: { reconnectAt: null },
                  } as any
                }
              >
                <Tab
                  tab={tab}
                  openTab={openTab}
                  closeTab={closeTab}
                  canCloseTab
                  makeTabPermanent={() => {}}
                  openContextMenu={() => {}}
                  closeContextMenu={() => {}}
                  isSelected={false}
                  onTabDrop={() => {}}
                />
              </ConnectionContext.Provider>
            </IdeReactContext.Provider>
          </UnsavedDocsContext.Provider>
        </SplitTestContext.Provider>
      </EditorSessionContext.Provider>
    </SnapshotContext.Provider>
  )

  return { openTab, closeTab }
}

describe('Tab history and mouse behavior', function () {
  it('defers middle-click closing and prevents the native aux-click action', async function () {
    const { closeTab } = renderTab()
    const tab = screen.getByRole('tab')

    fireEvent.mouseUp(tab, { button: 1 })
    expect(closeTab).not.to.have.been.called

    const auxClick = new MouseEvent('auxclick', {
      button: 1,
      bubbles: true,
      cancelable: true,
    })
    tab.dispatchEvent(auxClick)
    expect(auxClick.defaultPrevented).to.equal(true)
    await waitFor(() => expect(closeTab).to.have.been.calledOnce)
  })

  it('keeps a snapshot-open tab enabled during a network stall', function () {
    const { openTab } = renderTab({ historyOt: true, savingStalled: true })
    const tab = screen.getByRole('tab')

    expect(tab.getAttribute('aria-disabled')).to.equal('false')
    fireEvent.click(tab, { button: 0 })
    expect(openTab).to.have.been.calledOnce
  })
})
