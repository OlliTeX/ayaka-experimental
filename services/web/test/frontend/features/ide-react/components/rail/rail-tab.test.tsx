import React from 'react'
import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import RailTab from '@/features/ide-react/components/rail/rail-tab'

describe('RailTab accessibility', function () {
  it('associates the indicator with the tab and labels the tooltip trigger', function () {
    render(
      <RailTab
        eventKey="home"
        icon="info"
        title="Home"
        open={true}
        indicator={<span>3</span>}
      />
    )

    const button = screen.getByRole('button', { name: 'Home' })
    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).to.exist
    expect(document.getElementById(descriptionId!)?.textContent).to.equal('3')
  })
})
