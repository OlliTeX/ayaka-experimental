import React from 'react'
import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import fetchMock from 'fetch-mock'
import DictionaryModalContent from '@/features/dictionary/components/dictionary-modal-content'
import { learnedWords } from '@/features/source-editor/extensions/spelling/learned-words'
import { OLModal } from '@/shared/components/ol/ol-modal'

describe('<DictionaryModalContent /> tooltip and removal', function () {
  let originalLearnedWords: Set<string>

  beforeEach(function () {
    originalLearnedWords = learnedWords.global
    learnedWords.global = new Set(['foo'])
  })

  afterEach(function () {
    learnedWords.global = originalLearnedWords
    fetchMock.removeRoutes().clearHistory()
  })

  function renderContent() {
    return render(
      <OLModal show onHide={() => {}}>
        <DictionaryModalContent handleHide={() => {}} />
      </OLModal>
    )
  }

  it('uses a label tooltip without a duplicate hidden description', async function () {
    renderContent()

    const button = screen.getByRole('button', {
      name: 'Remove from dictionary',
    })
    expect(button.getAttribute('aria-describedby')).to.be.null

    fireEvent.mouseOver(button)
    expect((await screen.findByRole('tooltip')).textContent).to.equal(
      'Remove from dictionary'
    )
  })

  it('removes a word through the existing request and update journey', async function () {
    fetchMock.post('/spelling/unlearn', 200)
    renderContent()

    fireEvent.click(
      screen.getByRole('button', { name: 'Remove from dictionary' })
    )

    await waitFor(() => expect(screen.queryByText('foo')).to.be.null)
    const calls = fetchMock.callHistory.calls('/spelling/unlearn')
    expect(calls).to.have.length(1)
    expect(JSON.parse(calls[0].options.body as string)).to.deep.equal({
      word: 'foo',
    })
  })
})
