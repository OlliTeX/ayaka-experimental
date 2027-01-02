import React from 'react'
import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import AddLabelModal from '@/features/history/components/change-list/add-label-modal'
import { HistoryContext } from '@/features/history/context/history-context'
import { SplitTestProvider } from '@/shared/context/split-test-context'

const LABELS_URL = '/project/project-1/labels'

describe('<AddLabelModal /> loading semantics', function () {
  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  function renderModal() {
    return render(
      <SplitTestProvider>
        <HistoryContext.Provider value={{ projectId: 'project-1' } as any}>
          <AddLabelModal show setShow={() => {}} version={1} />
        </HistoryContext.Provider>
      </SplitTestProvider>
    )
  }

  it('keeps the loading submit focusable without allowing a duplicate request', async function () {
    fetchMock.post(LABELS_URL, new Promise(() => {}))
    renderModal()

    const emptySubmit = screen.getByRole('button', { name: 'Add label' })
    expect((emptySubmit as HTMLButtonElement).disabled).to.equal(true)

    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'reviewed' },
    })
    const submit = screen.getByRole('button', { name: 'Add label' })
    expect((submit as HTMLButtonElement).disabled).to.equal(false)
    fireEvent.click(submit)

    await waitFor(() =>
      expect(submit.getAttribute('data-ol-loading')).to.equal('true')
    )
    expect((submit as HTMLButtonElement).disabled).to.equal(false)
    expect(submit.getAttribute('aria-disabled')).to.equal('true')

    fireEvent.click(submit)
    await waitFor(() =>
      expect(fetchMock.callHistory.calls(LABELS_URL)).to.have.length(1)
    )
  })
})
