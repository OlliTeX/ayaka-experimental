import { expect } from 'chai'
import sinon from 'sinon'
import fetchMock from 'fetch-mock'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import UnableToSyncModal from '@/features/ide-react/components/modals/unable-to-sync-modal'
import * as eventTracking from '@/infrastructure/event-tracking'
import { PermissionsLevel } from '@/features/ide-react/types/permissions'
import { SplitTestProvider } from '@/shared/context/split-test-context'

const PROJECT_ID = 'project-123'
const ROOT_FOLDER_ID = 'root-folder-id'
const UPLOAD_URL = `express:/project/${PROJECT_ID}/upload`

describe('<UnableToSyncModal />', function () {
  let sendMBSpy: sinon.SinonSpy
  let onHide: sinon.SinonStub

  const renderModal = (props: { show?: boolean } = {}) =>
    render(
      <SplitTestProvider>
        <UnableToSyncModal
          reason="offline"
          baseContent="server content"
          targetContent="offline content"
          docName="main.tex"
          rootFolderId={ROOT_FOLDER_ID}
          show
          onHide={onHide}
          {...props}
        />
      </SplitTestProvider>
    )

  const renderRefused = ({
    beforeClose = sinon.stub().resolves(),
    permissionsLevel = 'readOnly',
  }: {
    beforeClose?: () => Promise<void>
    permissionsLevel?: PermissionsLevel
  } = {}) =>
    render(
      <SplitTestProvider>
        <UnableToSyncModal
          reason="refused"
          beforeClose={beforeClose}
          permissionsLevel={permissionsLevel}
          show
          onHide={onHide}
        />
      </SplitTestProvider>
    )

  const clickSaveAsNewFile = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Save as new file' }))

  beforeEach(function () {
    window.metaAttributesCache.set('ol-project_id', PROJECT_ID)
    sendMBSpy = sinon.spy(eventTracking, 'sendMB')
    onHide = sinon.stub()
  })

  afterEach(function () {
    sendMBSpy.restore()
    fetchMock.removeRoutes().clearHistory()
  })

  it('emits unable-to-sync-modal-shown when the modal is shown', function () {
    renderModal()

    expect(sendMBSpy).to.have.been.calledOnceWith('unable-to-sync-modal-shown')
  })

  it('does not emit unable-to-sync-modal-shown while hidden', function () {
    renderModal({ show: false })

    expect(sendMBSpy).not.to.have.been.called
  })

  it('emits a discard-changes click and hides the modal', function () {
    renderModal()

    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))

    expect(sendMBSpy).to.have.been.calledWithMatch(
      'unable-to-sync-modal-click',
      { action: 'discard-changes' }
    )
    expect(onHide).to.have.been.calledOnce
  })

  it('emits a save-new-file click and hides the modal when the upload succeeds', async function () {
    fetchMock.post(UPLOAD_URL, { status: 200, body: {} })

    renderModal()
    clickSaveAsNewFile()

    await waitFor(() => expect(onHide).to.have.been.calledOnce)
    expect(sendMBSpy).to.have.been.calledWithMatch(
      'unable-to-sync-modal-click',
      { action: 'save-new-file' }
    )
  })

  it('emits unable-to-sync-modal-error-shown when the upload fails', async function () {
    fetchMock.post(UPLOAD_URL, 500)

    renderModal()
    clickSaveAsNewFile()

    await screen.findByRole('link', { name: 'download the file' })
    expect(sendMBSpy).to.have.been.calledWith(
      'unable-to-sync-modal-error-shown'
    )
    expect(onHide).not.to.have.been.called
  })

  describe('downloading', function () {
    let anchorClickStub: sinon.SinonStub

    beforeEach(function () {
      // jsdom implements neither object URLs nor anchor-triggered downloads.
      window.URL.createObjectURL = sinon.stub().returns('blob:fake')
      window.URL.revokeObjectURL = sinon.stub()
      anchorClickStub = sinon.stub(HTMLAnchorElement.prototype, 'click')
    })

    afterEach(function () {
      anchorClickStub.restore()
      delete (window.URL as Partial<typeof window.URL>).createObjectURL
      delete (window.URL as Partial<typeof window.URL>).revokeObjectURL
    })

    it('emits a download click from the upload error notification', async function () {
      fetchMock.post(UPLOAD_URL, 500)

      renderModal()
      clickSaveAsNewFile()

      const downloadLink = await screen.findByRole('link', {
        name: 'download the file',
      })
      fireEvent.click(downloadLink)

      expect(sendMBSpy).to.have.been.calledWithMatch(
        'unable-to-sync-modal-click',
        { action: 'download' }
      )
      expect(anchorClickStub).to.have.been.calledOnce

      // Let the deferred revokeObjectURL run before the shims are removed.
      await new Promise(resolve => setTimeout(resolve, 0))
    })
  })

  describe('when history refused the changes', function () {
    it('says the user now has view-only access, and offers to discard the changes', function () {
      renderRefused()

      screen.getByText('Your offline edits couldn’t be synced')
      screen.getByText(
        'You now have view-only access to this project, so we couldn’t add your offline changes.'
      )
      screen.getByRole('button', { name: 'Discard changes' })
    })

    it('says the user now has review-only access, when they can still review', function () {
      renderRefused({ permissionsLevel: 'review' })

      screen.getByText(
        'You now have review-only access to this project, so we couldn’t add your offline changes.'
      )
    })

    it('lets go of the kept work before hiding, when the changes are discarded', async function () {
      const beforeClose = sinon.stub().resolves()
      renderRefused({ beforeClose })

      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))

      await waitFor(() => expect(onHide).to.have.been.calledOnce)
      expect(beforeClose).to.have.been.calledOnce
      expect(beforeClose).to.have.been.calledBefore(onHide)
    })

    it('shows the discard as in progress until the kept work is let go of', async function () {
      let letGo: () => void = () => {}
      const beforeClose = sinon.stub().returns(
        new Promise<void>(resolve => {
          letGo = resolve
        })
      )
      renderRefused({ beforeClose })

      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))

      const busy = await screen.findByRole('button', { name: 'Loading' })
      expect(busy.getAttribute('aria-disabled')).to.equal('true')
      expect(onHide).to.not.have.been.called

      letGo()
      await waitFor(() => expect(onHide).to.have.been.calledOnce)
    })

    it('stays open and says so when the kept work could not be let go of', async function () {
      const beforeClose = sinon.stub().rejects(new Error('still stored'))
      renderRefused({ beforeClose })

      fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }))

      await screen.findByText('We couldn’t discard your changes. Try again.')
      expect(onHide).to.not.have.been.called
    })
  })
})
