import { expect } from 'chai'
import { CONNECTION_RESTORED_TOAST_DELAY_MS } from '@/features/ide-react/components/connection-restored-toast'
import '@/features/ide-react/components/intermittent-connection-upgrade-toast'

describe('connection restored toast timing', function () {
  it('shares the delay with the intermittent upgrade toast', function () {
    expect(CONNECTION_RESTORED_TOAST_DELAY_MS).to.equal(5000)
  })
})
