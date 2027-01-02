import React from 'react'
import { expect } from 'chai'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import CreateTagModal from '@/features/project-list/components/modals/create-tag-modal'
import DeleteTagModal from '@/features/project-list/components/modals/delete-tag-modal'
import { EditTagModal } from '@/features/project-list/components/modals/edit-tag-modal'
import { ManageTagModal } from '@/features/project-list/components/modals/manage-tag-modal'
import { renderWithProjectListContext } from '../../helpers/render-with-context'
import { tags } from '../../fixtures/tags-data'

const tag = tags[0]

function expectLoadingButton(button: HTMLButtonElement) {
  expect(button.disabled).to.equal(false)
  expect(button.getAttribute('aria-disabled')).to.equal('true')
  expect(button.getAttribute('data-ol-loading')).to.equal('true')
}

describe('tag modals loading semantics', function () {
  beforeEach(function () {
    window.metaAttributesCache.set('ol-tags', [tag])
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('keeps Create focusable during a pending request without submitting twice', async function () {
    fetchMock.post('/tag', new Promise(() => {}))
    renderWithProjectListContext(
      <CreateTagModal
        id="create-tag"
        show
        onCreate={() => {}}
        onClose={() => {}}
      />
    )

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'new tag' },
    })
    const createButton = screen.getByRole('button', { name: 'Create' })
    fireEvent.click(createButton)

    await waitFor(() =>
      expect(createButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expectLoadingButton(createButton)

    fireEvent.click(createButton)
    expect(fetchMock.callHistory.calls('/tag')).to.have.length(1)
  })

  it('keeps Delete focusable during a pending request without deleting twice', async function () {
    fetchMock.delete('/tag/tag-1', new Promise(() => {}))
    renderWithProjectListContext(
      <DeleteTagModal
        id="delete-tag"
        tag={tag}
        onDelete={() => {}}
        onClose={() => {}}
      />
    )

    const deleteButton = screen.getByRole('button', { name: 'Delete' })
    fireEvent.click(deleteButton)

    await waitFor(() =>
      expect(deleteButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expectLoadingButton(deleteButton)

    fireEvent.click(deleteButton)
    expect(fetchMock.callHistory.calls('/tag/tag-1')).to.have.length(1)
  })

  it('keeps Save focusable during an edit request and preserves unchanged-form disabling', async function () {
    fetchMock.post('/tag/tag-1/edit', new Promise(() => {}))
    renderWithProjectListContext(
      <EditTagModal
        id="edit-tag"
        tag={tag}
        onEdit={() => {}}
        onClose={() => {}}
      />
    )

    const saveButton = screen.getByRole('button', { name: 'Save' })
    await waitFor(() => expect(saveButton.disabled).to.equal(true))

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'updated tag' },
    })
    await waitFor(() => expect(saveButton.disabled).to.equal(false))
    fireEvent.click(saveButton)

    await waitFor(() =>
      expect(saveButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expectLoadingButton(saveButton)

    fireEvent.click(saveButton)
    expect(fetchMock.callHistory.calls('/tag/tag-1/edit')).to.have.length(1)
  })

  it('keeps Manage delete focusable during a pending delete and disables Save', async function () {
    fetchMock.delete('/tag/tag-1', new Promise(() => {}))
    renderWithProjectListContext(
      <ManageTagModal
        id="manage-tag"
        tag={tag}
        onEdit={() => {}}
        onDelete={() => {}}
        onClose={() => {}}
      />
    )

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'updated tag' },
    })
    const saveButton = screen.getByRole('button', { name: 'Save' })
    const deleteButton = screen.getByRole('button', { name: 'Delete Tag' })
    await waitFor(() => expect(saveButton.disabled).to.equal(false))
    fireEvent.click(deleteButton)

    await waitFor(() =>
      expect(deleteButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expectLoadingButton(deleteButton)
    expect(saveButton.disabled).to.equal(true)

    fireEvent.click(deleteButton)
    expect(fetchMock.callHistory.calls('/tag/tag-1')).to.have.length(1)
  })

  it('keeps Manage update and delete actions in their respective loading states', async function () {
    fetchMock.post('/tag/tag-1/edit', new Promise(() => {}))
    fetchMock.delete('/tag/tag-1', new Promise(() => {}))
    renderWithProjectListContext(
      <ManageTagModal
        id="manage-tag"
        tag={tag}
        onEdit={() => {}}
        onDelete={() => {}}
        onClose={() => {}}
      />
    )

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'updated tag' },
    })
    const saveButton = screen.getByRole('button', { name: 'Save' })
    const deleteButton = screen.getByRole('button', { name: 'Delete Tag' })
    await waitFor(() => expect(saveButton.disabled).to.equal(false))
    fireEvent.click(saveButton)

    await waitFor(() =>
      expect(saveButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expectLoadingButton(saveButton)
    expect(deleteButton.disabled).to.equal(true)

    fireEvent.click(deleteButton)
    expect(fetchMock.callHistory.calls('/tag/tag-1/edit')).to.have.length(1)
    expect(fetchMock.callHistory.calls('/tag/tag-1')).to.have.length(0)
  })
})
