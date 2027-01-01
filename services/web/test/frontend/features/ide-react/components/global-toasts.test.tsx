import { expect } from 'chai'
import { act, render, screen } from '@testing-library/react'
import { GlobalToasts } from '@/features/ide-react/components/global-toasts'

describe('GlobalToasts intermittent upgrade generator', function () {
  it('shows the registered intermittent connection upgrade toast', async function () {
    render(<GlobalToasts />)

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('ide:show-toast', {
          detail: { key: 'intermittent-connection-upgrade-prompt' },
        })
      )
    })

    expect(
      await screen.findByText('edit_offline_for_longer', {}, { timeout: 5000 })
    ).to.exist
  })
})
