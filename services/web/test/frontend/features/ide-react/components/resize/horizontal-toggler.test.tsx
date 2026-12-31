import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import { HorizontalToggler } from '@/features/ide-react/components/resize/horizontal-toggler'

describe('HorizontalToggler accessibility', function () {
  it('labels the icon-only toggler through OLTooltip', function () {
    render(
      <HorizontalToggler
        id="panel-toggle"
        isOpen
        setIsOpen={() => {}}
        togglerType="west"
        tooltipWhenOpen="Close panel"
        tooltipWhenClosed="Open panel"
      />
    )

    const button = screen.getByRole('button', { name: 'Close panel' })
    expect(button.getAttribute('aria-label')).to.equal('Close panel')
    expect(button.querySelector('.material-symbols')).to.exist
  })
})
