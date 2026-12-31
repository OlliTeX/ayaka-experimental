import { expect } from 'chai'
import sinon from 'sinon'
import { FC, PropsWithChildren } from 'react'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import { SnapshotContext } from '@/features/ide-react/context/snapshot-context'
import { FileTreeDataContext } from '@/shared/context/file-tree-data-context'
import RequestAccessModal from '@/features/ide-react/components/toolbar/request-access-modal'
import { renderWithEditorContext } from '../../../../helpers/render-with-context'
import { PROJECT_ID } from '../../../../helpers/editor-providers'

const requestUrl = `/project/${PROJECT_ID}/request-access`

const MockSnapshotProvider: FC<PropsWithChildren> = ({ children }) => (
  <SnapshotContext.Provider
    value={
      {
        historyOt: true,
        historyOtReady: true,
        abandonedWorkSent: true,
        fileTreeFromHistory: true,
        snapshot: undefined,
        snapshotVersion: 0,
      } as any
    }
  >
    {children}
  </SnapshotContext.Provider>
)

const MockFileTreeDataProvider: FC<PropsWithChildren> = ({ children }) => (
  <FileTreeDataContext.Provider
    value={
      {
        fileTreeData: undefined,
        fileCount: 0,
        fileTreeReadOnly: true,
        hasFolders: false,
        selectedEntities: [],
        setSelectedEntities: () => {},
        dispatchRename: () => {},
        dispatchMove: () => {},
        dispatchDelete: () => {},
        dispatchCreateFolder: () => {},
        dispatchCreateDoc: () => {},
        dispatchCreateFile: () => {},
      } as any
    }
  >
    {children}
  </FileTreeDataContext.Provider>
)

const historyProviders = {
  SnapshotProvider: MockSnapshotProvider,
  FileTreeDataProvider: MockFileTreeDataProvider,
}

function requestedPrivilegeLevel() {
  const body = fetchMock.callHistory.lastCall(requestUrl)?.options.body
  return JSON.parse(body as string).privilegeLevel
}

describe('<RequestAccessModal />', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
    fetchMock.post(requestUrl, 204)
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  describe('for a viewer', function () {
    it('offers editor and reviewer access, with editor selected', async function () {
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={() => {}} onCancel={() => {}} />,
        { permissionsLevel: 'readOnly' }
      )

      const dialog = await screen.findByRole('dialog')
      within(dialog).getByRole('heading', { name: 'Request access' })
      within(dialog).getByRole('group', { name: 'Choose your access level' })
      // The radio's description is part of its label, so match the start
      expect(
        within(dialog).getByRole('radio', { name: /^Editor/ })
      ).to.have.property('checked', true)
      expect(
        within(dialog).getByRole('radio', { name: /^Reviewer/ })
      ).to.have.property('checked', false)
    })

    it('requests reviewer access when reviewer is chosen', async function () {
      const onSuccess = sinon.stub()
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={onSuccess} onCancel={() => {}} />,
        { permissionsLevel: 'readOnly' }
      )

      const dialog = await screen.findByRole('dialog')
      fireEvent.click(within(dialog).getByRole('radio', { name: /^Reviewer/ }))
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Send request' })
      )

      await waitFor(() => expect(onSuccess).to.have.been.calledWith('review'))
      expect(requestedPrivilegeLevel()).to.equal('review')
    })
  })

  describe('for a viewer where the file tree is in history', function () {
    beforeEach(function () {
      window.metaAttributesCache.set('ol-otMigrationStage', 11)
    })

    afterEach(function () {
      window.metaAttributesCache.delete('ol-otMigrationStage')
    })

    it('offers only editor access', async function () {
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={() => {}} onCancel={() => {}} />,
        { permissionsLevel: 'readOnly', providers: historyProviders }
      )

      const dialog = await screen.findByRole('dialog')
      within(dialog).getByRole('heading', { name: 'Request editor access' })
      expect(within(dialog).queryByRole('radio')).to.be.null
    })

    it('requests editor access', async function () {
      const onSuccess = sinon.stub()
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={onSuccess} onCancel={() => {}} />,
        { permissionsLevel: 'readOnly', providers: historyProviders }
      )

      const dialog = await screen.findByRole('dialog')
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Send request' })
      )

      await waitFor(() =>
        expect(onSuccess).to.have.been.calledWith('readAndWrite')
      )
      expect(requestedPrivilegeLevel()).to.equal('readAndWrite')
    })
  })

  describe('when the request fails', function () {
    it('shows the error, keeps the modal open, and clears it on cancel', async function () {
      fetchMock.removeRoutes().clearHistory()
      fetchMock.post(requestUrl, 500)
      const onSuccess = sinon.stub()
      const onCancel = sinon.stub()
      const { rerender } = renderWithEditorContext(
        <RequestAccessModal show onSuccess={onSuccess} onCancel={onCancel} />,
        { permissionsLevel: 'readOnly' }
      )

      const dialog = await screen.findByRole('dialog')
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Send request' })
      )

      await within(dialog).findByText('Sorry, something went wrong')
      expect(onSuccess).not.to.have.been.called

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(onCancel).to.have.been.calledOnce

      // The modal stays mounted between opens, so a reopen must start clean
      rerender(
        <RequestAccessModal
          show={false}
          onSuccess={onSuccess}
          onCancel={onCancel}
        />
      )
      rerender(
        <RequestAccessModal show onSuccess={onSuccess} onCancel={onCancel} />
      )
      const reopened = await screen.findByRole('dialog')
      expect(within(reopened).queryByText('Sorry, something went wrong')).to.be
        .null
    })
  })

  describe('for a reviewer', function () {
    it('explains they are a reviewer and offers no choice', async function () {
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={() => {}} onCancel={() => {}} />,
        { permissionsLevel: 'review' }
      )

      const dialog = await screen.findByRole('dialog')
      within(dialog).getByRole('heading', { name: 'Request editor access' })
      within(dialog).getByText(
        'You already have reviewer access. You can request editor access to edit content directly.'
      )
      expect(within(dialog).queryByRole('radio')).to.be.null
    })

    it('requests editor access', async function () {
      const onSuccess = sinon.stub()
      renderWithEditorContext(
        <RequestAccessModal show onSuccess={onSuccess} onCancel={() => {}} />,
        { permissionsLevel: 'review' }
      )

      const dialog = await screen.findByRole('dialog')
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Send request' })
      )

      await waitFor(() =>
        expect(onSuccess).to.have.been.calledWith('readAndWrite')
      )
      expect(requestedPrivilegeLevel()).to.equal('readAndWrite')
    })
  })
})
