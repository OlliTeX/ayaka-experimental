import { expect } from 'chai'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import fetchMock from 'fetch-mock'
import sinon from 'sinon'
import type { TFunction } from 'i18next'
import SystemMessagesPage from '@modules/admin-tools/frontend/js/system-messages/components/system-messages-page'
import { openProjectAction } from '@modules/admin-tools/frontend/js/shared/project-status'
import ProjectsList from '@modules/admin-tools/frontend/js/shared/projects-list'
import { useSidebarNavEntries } from '@/shared/components/sidebar/sidebar-nav-entries'

const t = ((key: string) => key) as TFunction

function RailHarness() {
  const entries = useSidebarNavEntries()
  return entries ? <div>{entries.node}</div> : null
}

describe('admin confirmations', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
    sinon.restore()
  })

  it('opens a project in a new tab only when the action is run', async function () {
    const open = sinon.stub(window, 'open')
    const action = openProjectAction(t, 'project-123')

    expect(open).not.to.have.been.called
    await action.run({ sendEmail: false, toUserId: null })
    expect(open).to.have.been.calledOnceWithExactly(
      '/project/project-123',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('requires confirmation before opening a project from the admin list', async function () {
    const open = sinon.stub(window, 'open')
    fetchMock.get('express:/admin/projects/list', {
      status: 200,
      body: {
        query: {
          page: 1,
          pageSize: 10,
          search: '',
          status: 'all',
          sort: 'lastUpdated',
          order: 'desc',
        },
        total: 1,
        page: 1,
        counts: { all: 1, active: 1, archived: 0, trashed: 0, deleted: 0 },
        projects: [
          {
            id: 'project-123',
            name: 'Example project',
            status: 'active',
            lastUpdated: '2026-01-01T00:00:00.000Z',
            owner: { id: 'owner-1', email: 'owner@example.com' },
          },
        ],
      },
    })

    render(
      <ProjectsList
        url="/admin/projects/list"
        id="admin-projects"
        active
        placeholder="Search projects"
      />
    )
    const openButton = await screen.findByRole('button', {
      name: 'Open Project',
    })
    fireEvent.click(openButton)

    const dialog = await screen.findByRole('dialog')
    expect(open).not.to.have.been.called
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Open Project' })
    )
    await waitFor(() => expect(open).to.have.been.calledOnce)
    expect(open).to.have.been.calledWith(
      '/project/project-123',
      '_blank',
      'noopener,noreferrer'
    )
  })

  it('does not create a system message before confirmation', async function () {
    fetchMock.post('express:/admin/messages/list', {
      status: 200,
      body: [],
    })
    fetchMock.post('express:/admin/messages', { status: 200 })

    render(<SystemMessagesPage />)
    await waitFor(() =>
      expect(
        fetchMock.callHistory.calls('express:/admin/messages/list')
      ).to.have.length(1)
    )

    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Maintenance window' },
    })
    fireEvent.click(screen.getByTestId('sm-add'))

    expect(await screen.findByRole('dialog')).to.exist
    expect(
      fetchMock.callHistory.calls('express:/admin/messages')
    ).to.have.length(0)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).to.equal(null)
    )
    expect(
      fetchMock.callHistory.calls('express:/admin/messages')
    ).to.have.length(0)
  })

  it('creates a system message only after confirmation', async function () {
    fetchMock.post('express:/admin/messages/list', {
      status: 200,
      body: [],
    })
    fetchMock.post('express:/admin/messages', { status: 200 })

    render(<SystemMessagesPage />)
    await waitFor(() =>
      expect(
        fetchMock.callHistory.calls('express:/admin/messages/list')
      ).to.have.length(1)
    )

    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Editor notice' },
    })
    fireEvent.click(screen.getByText('Editor (IDE)'))
    fireEvent.click(screen.getByTestId('sm-add'))
    fireEvent.click(await screen.findByRole('button', { name: 'Post message' }))

    await waitFor(() =>
      expect(
        fetchMock.callHistory.calls('express:/admin/messages')
      ).to.have.length(1)
    )
    const call = fetchMock.callHistory.calls('express:/admin/messages')[0]
    expect(JSON.parse(call.options.body as string)).to.deep.equal({
      content: 'Editor notice',
      placements: ['editor'],
      unremovable: false,
    })
  })

  it('clears messages only after confirmation', async function () {
    fetchMock.post('express:/admin/messages/list', {
      status: 200,
      body: [
        {
          _id: 'abc123456789abcdef01234567',
          content: 'Existing message',
          placements: [],
        },
      ],
    })
    fetchMock.post('express:/admin/messages/clear', { status: 200 })

    render(
      <>
        <SystemMessagesPage />
        <RailHarness />
      </>
    )
    fireEvent.click(screen.getByText('Current messages'))
    expect(await screen.findByText('Existing message')).to.exist

    fireEvent.click(screen.getByTestId('sm-clear'))
    expect(await screen.findByRole('dialog')).to.exist
    expect(
      fetchMock.callHistory.calls('express:/admin/messages/clear')
    ).to.have.length(0)

    fireEvent.click(
      screen.getByRole('button', { name: 'Clear all messages' })
    )
    await waitFor(() =>
      expect(
        fetchMock.callHistory.calls('express:/admin/messages/clear')
      ).to.have.length(1)
    )
  })
})
