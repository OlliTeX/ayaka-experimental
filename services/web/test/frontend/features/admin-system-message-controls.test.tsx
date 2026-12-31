import { expect } from 'chai'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import fetchMock from 'fetch-mock'
import SystemMessagesPage from '@modules/admin-tools/frontend/js/system-messages/components/system-messages-page'
import { useSidebarNavEntries } from '@/shared/components/sidebar/sidebar-nav-entries'

const messageId = 'abc123456789abcdef01234567'
const messageUrl = `express:/admin/messages/${messageId}`

function RailHarness() {
  const entries = useSidebarNavEntries()
  return entries ? <div>{entries.node}</div> : null
}

async function renderCurrentMessages() {
  render(
    <>
      <SystemMessagesPage />
      <RailHarness />
    </>
  )
  fireEvent.click(screen.getByText('Current messages'))
  expect(await screen.findByText('Existing message')).to.exist
  return document.querySelector(`[data-sm-message-id="${messageId}"]`)!
}

describe('fork system-message controls', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
    fetchMock.post('express:/admin/messages/list', {
      status: 200,
      body: [
        {
          _id: messageId,
          content: 'Existing message',
          placements: [],
        },
      ],
    })
    fetchMock.patch(messageUrl, { status: 200 })
    fetchMock.delete(messageUrl, { status: 200 })
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('updates a message placement', async function () {
    const row = await renderCurrentMessages()
    fireEvent.click(within(row as HTMLElement).getByText('Editor (IDE)'))

    await waitFor(() =>
      expect(fetchMock.callHistory.calls(messageUrl)).to.have.length(1)
    )
    const call = fetchMock.callHistory.calls(messageUrl)[0]
    expect(call.options.method).to.equal('patch')
    expect(JSON.parse(call.options.body as string)).to.deep.equal({
      placements: ['editor'],
    })
  })

  it('toggles whether the message is unremovable', async function () {
    const row = await renderCurrentMessages()
    fireEvent.click(within(row as HTMLElement).getByRole('switch'))

    await waitFor(() =>
      expect(fetchMock.callHistory.calls(messageUrl)).to.have.length(1)
    )
    const call = fetchMock.callHistory.calls(messageUrl)[0]
    expect(JSON.parse(call.options.body as string)).to.deep.equal({
      unremovable: true,
    })
  })

  it('deletes a single message', async function () {
    const row = await renderCurrentMessages()
    fireEvent.click(
      within(row as HTMLElement).getByRole('button', {
        name: /Delete message/,
      })
    )

    await waitFor(() =>
      expect(fetchMock.callHistory.calls(messageUrl)).to.have.length(1)
    )
    const call = fetchMock.callHistory.calls(messageUrl)[0]
    expect(call.options.method).to.equal('delete')
    expect(await screen.findByText('Message deleted.')).to.exist
  })
})
