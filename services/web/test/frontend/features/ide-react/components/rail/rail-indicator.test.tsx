import React from 'react'
import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import { RailIndicator } from '@/features/ide-react/components/rail/rail-indicator'

describe('RailIndicator accessibility', function () {
  it('renders a separate accessible label when provided', function () {
    const { container } = render(
      <RailIndicator
        count={3}
        type="info"
        accessibilityLabel="3 unread messages"
      />
    )

    expect(screen.getByText('3')).to.exist
    expect(container.querySelector('.visually-hidden')?.textContent).to.equal(
      '3 unread messages'
    )
  })

  it('keeps the numeric badge unchanged without a label', function () {
    const { container } = render(<RailIndicator count={3} type="info" />)

    expect(screen.getByText('3')).to.exist
    expect(container.querySelector('.visually-hidden')).to.equal(null)
  })
})
