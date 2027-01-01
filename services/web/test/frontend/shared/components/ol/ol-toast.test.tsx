import { expect } from 'chai'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import sinon from 'sinon'
import { OLToast } from '@/shared/components/ol/ol-toast'

describe('OLToast close button', function () {
  it('calls onCloseButtonClick and dismisses the toast', async function () {
    const onCloseButtonClick = sinon.stub()
    const onDismiss = sinon.stub()
    render(
      <OLToast
        type="info"
        content="Connection upgrade"
        isDismissible
        onCloseButtonClick={onCloseButtonClick}
        onDismiss={onDismiss}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(onCloseButtonClick).to.have.been.calledOnce
    await waitFor(() => expect(onDismiss).to.have.been.calledOnce)
  })
})
