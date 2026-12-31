import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import ClickableElementEnhancer from '@/shared/components/clickable-element-enhancer'

describe('ClickableElementEnhancer', function () {
  it('lets a native click inside the element activate it once', function () {
    const onClick = sinon.spy()
    render(
      <ClickableElementEnhancer onClick={onClick}>
        <button type="button">Open</button>
      </ClickableElementEnhancer>
    )

    const button = screen.getByRole('button', { name: 'Open' })
    fireEvent.mouseDown(button)
    fireEvent.click(button)

    expect(onClick).to.have.been.calledOnce
  })

  it('activates when the mouse is released near the element', function () {
    const onClick = sinon.spy()
    render(
      <ClickableElementEnhancer onClick={onClick} offset={50}>
        <button type="button">Open</button>
      </ClickableElementEnhancer>
    )

    const button = screen.getByRole('button', { name: 'Open' })
    sinon.stub(button, 'getBoundingClientRect').returns({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      top: 0,
      right: 100,
      bottom: 100,
      left: 0,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent.mouseDown(button)
    fireEvent.mouseUp(document, { clientX: 50, clientY: 50 })

    expect(onClick).to.have.been.calledOnce
  })

  it('does not activate when the mouse is released far away', function () {
    const onClick = sinon.spy()
    render(
      <ClickableElementEnhancer onClick={onClick} offset={50}>
        <button type="button">Open</button>
      </ClickableElementEnhancer>
    )

    const button = screen.getByRole('button', { name: 'Open' })
    sinon.stub(button, 'getBoundingClientRect').returns({
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      top: 0,
      right: 100,
      bottom: 100,
      left: 0,
      toJSON: () => ({}),
    } as DOMRect)
    fireEvent.mouseDown(button)
    fireEvent.mouseUp(document, { clientX: 500, clientY: 500 })

    expect(onClick).to.not.have.been.called
  })
})
