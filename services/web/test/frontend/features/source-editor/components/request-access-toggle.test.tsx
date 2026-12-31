import { expect } from 'chai'
import { fireEvent, screen, within } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import RequestAccessToggle from '@/features/source-editor/components/request-access-toggle'
import { renderWithEditorContext } from '../../../helpers/render-with-context'
import { PROJECT_ID } from '../../../helpers/editor-providers'

const requestUrl = `/project/${PROJECT_ID}/request-access`

describe('<RequestAccessToggle />', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('shows "View only" for a viewer', function () {
    renderWithEditorContext(<RequestAccessToggle variant="view-only" />, {
      permissionsLevel: 'readOnly',
    })
    screen.getByText('View only')
    screen.getByRole('button', { name: 'Request access' })
  })

  it('names reviewer access as requested when a viewer asks for it', async function () {
    fetchMock.post(requestUrl, 204)
    renderWithEditorContext(<RequestAccessToggle variant="view-only" />, {
      permissionsLevel: 'readOnly',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Request access' }))
    const dialog = await screen.findByRole('dialog')
    // The radio's description is part of its label, so match the start
    fireEvent.click(within(dialog).getByRole('radio', { name: /^Reviewer/ }))
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Send request' })
    )

    const requested = await screen.findByRole('button', {
      name: 'Reviewer access requested',
    })
    expect(requested).to.have.property('disabled', true)
  })

  it('shows "Comment only" for a reviewer on a project without track changes', function () {
    renderWithEditorContext(<RequestAccessToggle variant="comment-only" />, {
      permissionsLevel: 'review',
    })
    screen.getByText('Comment only')
    screen.getByRole('button', { name: 'Request access' })
  })

  it('requests access through the modal, then shows it as requested', async function () {
    fetchMock.post(requestUrl, 204)
    renderWithEditorContext(<RequestAccessToggle variant="view-only" />, {
      permissionsLevel: 'readOnly',
    })

    fireEvent.click(screen.getByRole('button', { name: 'Request access' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Send request' })
    )

    const requested = await screen.findByRole('button', {
      name: 'Edit access requested',
    })
    expect(requested).to.have.property('disabled', true)
    const body = fetchMock.callHistory.lastCall(requestUrl)?.options.body
    expect(JSON.parse(body as string)).to.deep.equal({
      privilegeLevel: 'readAndWrite',
    })
  })
})
