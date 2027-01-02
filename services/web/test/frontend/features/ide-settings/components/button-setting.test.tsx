import React from 'react'
import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import ButtonSetting from '@/features/ide-settings/components/button-setting'

describe('<ButtonSetting /> variants', function () {
  it('uses the secondary variant by default', function () {
    render(
      <ButtonSetting
        id="test-setting"
        label="Test setting"
        buttonText="Edit"
        onClick={() => {}}
      />
    )

    expect(screen.getByRole('button').className).to.contain('btn-secondary')
  })

  it('passes a custom variant to the button', function () {
    render(
      <ButtonSetting
        id="test-setting"
        label="Test setting"
        buttonText="Delete"
        onClick={() => {}}
        variant="danger"
      />
    )

    expect(screen.getByRole('button').className).to.contain('btn-danger')
  })
})
