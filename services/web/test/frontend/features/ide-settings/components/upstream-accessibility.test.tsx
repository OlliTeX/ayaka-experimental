import React from 'react'
import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import EditableLabel from '@/features/ide-react/components/toolbar/editable-label'
import ToggleSetting from '@/features/ide-settings/components/toggle-setting'
import OLFormSwitch from '@/shared/components/ol/ol-form-switch'
import OLFormControl from '@/shared/components/ol/ol-form-control'

describe('upstream accessibility details', function () {
  it('labels the editable project name input', function () {
    render(
      <EditableLabel
        initialText="Old name"
        ariaLabel="Project name"
        onChange={() => {}}
        onCancel={() => {}}
      />
    )
    expect(screen.getByRole('textbox', { name: 'Project name' })).to.exist
  })

  it('does not render an empty switch label', function () {
    const { container } = render(<OLFormSwitch id="switch-without-label" />)
    expect(container.querySelector('label')).to.equal(null)
  })

  it('shows a character count only when requested', function () {
    const { container, rerender } = render(
      <OLFormControl value="abc" maxLength={10} showCharacterCount />
    )
    expect(container.querySelector('.form-control-counter')?.textContent).to.equal(
      '3/10'
    )

    rerender(<OLFormControl value="abc" maxLength={10} />)
    expect(container.querySelector('.form-control-counter')).to.equal(null)
  })

  it('keeps the setting label as the switch accessible name', function () {
    render(
      <ToggleSetting
        id="setting-test"
        label="Enable feature"
        description="Description"
        checked={false}
        onChange={() => {}}
      />
    )
    expect(
      screen.getByRole('checkbox', { name: 'Enable feature' })
    ).to.exist
    expect(screen.getAllByText('Enable feature')).to.have.length(1)
  })
})
