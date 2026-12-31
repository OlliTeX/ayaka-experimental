import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import DSButton from '@/shared/components/ds/ds-button'

describe('DSButton', function () {
  it('suppresses loading clicks without making the button unfocusable', function () {
    const onClick = sinon.spy()
    render(
      <DSButton isLoading onClick={onClick}>
        Load
      </DSButton>
    )

    const button = screen.getByText('Load').closest('button')!
    expect(button.disabled).to.equal(false)
    expect(button.getAttribute('aria-disabled')).to.equal('true')
    expect(button.getAttribute('data-ol-loading')).to.equal('true')

    fireEvent.click(button)
    expect(onClick).to.not.have.been.called
  })

  it('retains the native disabled behavior when explicitly disabled', function () {
    const onClick = sinon.spy()
    render(
      <DSButton disabled onClick={onClick}>
        Load
      </DSButton>
    )

    const button = screen.getByText('Load').closest('button')!
    expect(button.disabled).to.equal(true)
    fireEvent.click(button)
    expect(onClick).to.not.have.been.called
  })
})
