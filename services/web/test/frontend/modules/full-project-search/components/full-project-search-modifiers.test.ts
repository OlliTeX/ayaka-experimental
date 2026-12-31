import React from 'react'
import { render, screen } from '@testing-library/react'
import { expect } from 'chai'
import { FullProjectSearchModifiers } from '@modules/full-project-search/frontend/js/components/full-project-search-modifiers'

describe('FullProjectSearchModifiers accessibility', function () {
  it('gives each modifier checkbox an accessible name', function () {
    render(React.createElement(FullProjectSearchModifiers))

    expect(screen.getByRole('checkbox', { name: 'Match case' })).to.exist
    expect(screen.getByRole('checkbox', { name: 'Regular expression' })).to.exist
    expect(screen.getByRole('checkbox', { name: 'Whole word' })).to.exist
  })
})
