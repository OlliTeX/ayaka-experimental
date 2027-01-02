import React from 'react'
import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import TagTooltip from '@/features/history/components/change-list/tag-tooltip'
import { HistoryContext } from '@/features/history/context/history-context'
import { EditorContext } from '@/shared/context/editor-context'
import { SplitTestProvider } from '@/shared/context/split-test-context'

const label = {
  id: 'label-1',
  comment: 'reviewed',
  version: 1,
  user_id: 'user-1',
  created_at: '2025-01-01T00:00:00.000Z',
  user_display_name: 'Test User',
}

const DELETE_LABEL_URL = '/project/project-1/labels/label-1'

describe('<TagTooltip /> loading semantics', function () {
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('keeps the delete button focusable without allowing a duplicate request', async function () {
    fetchMock.delete(DELETE_LABEL_URL, new Promise(() => {}), {
      name: 'delete-label',
    })

    render(
      <SplitTestProvider>
        <HistoryContext.Provider
          value={{ projectId: 'project-1', labels: [label] } as any}
        >
          <EditorContext.Provider value={{ isProjectOwner: true } as any}>
            <TagTooltip
              label={label}
              currentUserId="user-1"
              showTooltip={false}
            />
          </EditorContext.Provider>
        </HistoryContext.Provider>
      </SplitTestProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const deleteButton = screen.getByRole('button', { name: 'Delete label' })
    expect((deleteButton as HTMLButtonElement).disabled).to.equal(false)

    fireEvent.click(deleteButton)
    await waitFor(() =>
      expect(deleteButton.getAttribute('data-ol-loading')).to.equal('true')
    )
    expect((deleteButton as HTMLButtonElement).disabled).to.equal(false)
    expect(deleteButton.getAttribute('aria-disabled')).to.equal('true')

    fireEvent.click(deleteButton)
    await waitFor(() =>
      expect(fetchMock.callHistory.calls('delete-label')).to.have.length(1)
    )
  })
})
