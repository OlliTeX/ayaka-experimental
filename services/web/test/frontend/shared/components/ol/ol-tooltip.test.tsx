import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import OLTooltip from '@/shared/components/ol/ol-tooltip'

describe('OLTooltip accessibility', function () {
  it('names a label trigger and announces its shortcut', async function () {
    render(
      <OLTooltip
        id="label"
        type="label"
        description="Zoom out"
        shortcut="⇧⌘-"
      >
        <button>
          <span aria-hidden>icon</span>
        </button>
      </OLTooltip>
    )

    const button = screen.getByRole('button', { name: 'Zoom out' })
    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).to.exist
    expect(document.getElementById(descriptionId!)?.textContent).to.equal(
      'Shift Command minus'
    )

    fireEvent.mouseOver(button)
    expect((await screen.findByRole('tooltip')).textContent).to.equal(
      'Zoom out (⇧⌘-)'
    )
  })

  it('provides a description before a delayed tooltip is visible', function () {
    render(
      <OLTooltip
        id="delayed"
        description="More info"
        overlayProps={{ delay: 5000 }}
      >
        <button>Labs</button>
      </OLTooltip>
    )

    const button = screen.getByRole('button', { name: 'Labs' })
    fireEvent.focus(button)
    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).to.exist
    expect(document.getElementById(descriptionId!)?.textContent).to.equal(
      'More info'
    )
    expect(screen.queryByRole('tooltip')).to.not.exist
  })

  it('does not blur a trigger after a keyboard click', function () {
    const clickHandler = sinon.spy()
    render(
      <OLTooltip id="keyboard" description="More info">
        <button onClick={clickHandler}>Click me!</button>
      </OLTooltip>
    )

    const button = screen.getByRole('button', { name: 'Click me!' })
    button.focus()
    fireEvent.click(button, { detail: 0 })

    expect(clickHandler).to.have.been.calledOnce
    expect(document.activeElement).to.equal(button)
  })
})
