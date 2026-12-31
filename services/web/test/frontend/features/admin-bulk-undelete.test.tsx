import { expect } from 'chai'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import fetchMock from 'fetch-mock'
import ProjectsList from '@modules/admin-tools/frontend/js/shared/projects-list'

const deletedResult = {
  query: {
    page: 1,
    pageSize: 10,
    search: '',
    status: 'deleted',
    sort: 'deletedAt',
    order: 'desc',
  },
  total: 2,
  page: 1,
  counts: { all: 0, active: 0, archived: 0, trashed: 0, deleted: 2 },
  projects: [
    {
      id: 'deleted-1',
      name: 'First deleted project',
      status: 'deleted',
      deletedAt: '2026-01-02T00:00:00.000Z',
      owner: { id: 'owner-1', email: 'owner@example.com' },
    },
    {
      id: 'deleted-2',
      name: 'Second deleted project',
      status: 'deleted',
      deletedAt: '2026-01-01T00:00:00.000Z',
      owner: { id: 'owner-2', email: 'owner2@example.com' },
    },
  ],
}

describe('admin bulk undelete', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('restores every selected project after confirmation', async function () {
    fetchMock.get('express:/admin/projects/list', {
      status: 200,
      body: deletedResult,
    })
    fetchMock.post('express:/admin/project/deleted-1/undelete', {
      status: 200,
    })
    fetchMock.post('express:/admin/project/deleted-2/undelete', {
      status: 200,
    })

    render(
      <ProjectsList
        url="/admin/projects/list"
        id="admin-projects"
        active
        placeholder="Search projects"
      />
    )

    const first = await screen.findByText('First deleted project')
    expect(first).to.exist
    fireEvent.click(document.getElementById('admin-projects-select-deleted-1')!)
    fireEvent.click(document.getElementById('admin-projects-select-deleted-2')!)

    const toolbar = document.querySelector('.admin-panel-bulk-actions')!
    fireEvent.click(
      within(toolbar as HTMLElement).getByRole('button', { name: 'Restore' })
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      fetchMock.callHistory.calls('express:/admin/project/deleted-1/undelete')
    ).to.have.length(0)
    expect(
      fetchMock.callHistory.calls('express:/admin/project/deleted-2/undelete')
    ).to.have.length(0)

    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Restore' })
    )
    await waitFor(() => {
      expect(
        fetchMock.callHistory.calls('express:/admin/project/deleted-1/undelete')
      ).to.have.length(1)
      expect(
        fetchMock.callHistory.calls('express:/admin/project/deleted-2/undelete')
      ).to.have.length(1)
    })

    await waitFor(() =>
      expect(
        fetchMock.callHistory.calls('express:/admin/projects/list')
      ).to.have.length(2)
    )
  })
})
