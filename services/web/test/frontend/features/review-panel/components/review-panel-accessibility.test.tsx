import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import { ReviewPanelResolvedThreadsButton } from '@/features/review-panel/components/review-panel-resolved-threads-button'
import ReviewPanelEmptyState from '@/features/review-panel/components/review-panel-empty-state'
import { ChangeAction } from '@/features/review-panel/components/review-panel-change-action'

describe('review panel accessibility', function () {
  it('labels the resolved-threads trigger through OLTooltip', function () {
    render(<ReviewPanelResolvedThreadsButton />)

    const button = screen.getByRole('button', { name: 'Resolved comments' })
    expect(button.getAttribute('aria-label')).to.equal('Resolved comments')
    expect(button.querySelector('.material-symbols')?.textContent).to.equal(
      'inbox'
    )
  })

  it('labels review action buttons through OLTooltip', function () {
    render(
      <ChangeAction
        id="resolve-comment"
        label="Resolve comment"
        type="check"
        handleClick={() => {}}
      />
    )

    const button = screen.getByRole('button', { name: 'Resolve comment' })
    expect(button.getAttribute('aria-label')).to.equal('Resolve comment')
    expect(button.querySelector('.material-symbols')?.textContent).to.equal(
      'check'
    )
  })

  it('uses the review icon for the empty state', function () {
    const { container } = render(<ReviewPanelEmptyState />)

    expect(
      container.querySelector('.review-panel-empty-state-comment-icon .material-symbols')
        ?.textContent
    ).to.equal('rate_review')
    expect(screen.getByText('No comments or suggestions')).to.exist
  })
})
