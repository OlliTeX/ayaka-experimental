import { expect } from 'chai'
import { act, fireEvent, render, screen } from '@testing-library/react'
import sinon from 'sinon'
import { CopyToClipboard } from '@/shared/components/copy-to-clipboard'

describe('CopyToClipboard accessibility', function () {
  let clock: sinon.SinonFakeTimers
  let originalClipboard: PropertyDescriptor | undefined
  let writeText: sinon.SinonStub

  beforeEach(function () {
    clock = sinon.useFakeTimers()
    originalClipboard = Object.getOwnPropertyDescriptor(
      navigator,
      'clipboard'
    )
    writeText = sinon.stub().resolves()
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
  })

  afterEach(function () {
    clock.restore()
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard)
    } else {
      delete (navigator as any).clipboard
    }
  })

  it('honors an accessible label override and announces copied content', async function () {
    render(
      <CopyToClipboard
        content="project-url"
        tooltipId="copy-project"
        accessibilityLabel="Copy project URL"
      />
    )

    const button = screen.getByRole('button', { name: 'Copy project URL' })
    fireEvent.click(button)
    await act(async () => {
      await Promise.resolve()
    })

    expect(writeText).to.have.been.calledWith('project-url')
    expect(screen.getByRole('status').textContent).to.equal('Copied')
  })

  it('uses the label tooltip and updates button text after copying', async function () {
    render(
      <CopyToClipboard
        content="clone-url"
        tooltipId="copy-clone"
        kind="button"
      />
    )

    const button = screen.getByRole('button', { name: 'Copy' })
    fireEvent.click(button)
    await act(async () => {
      await Promise.resolve()
    })

    expect(button.textContent).to.contain('Copied')
    expect(screen.getByRole('status').textContent).to.equal('Copied')
  })
})
