import React from 'react'
import { render } from '@testing-library/react'
import { expect } from 'chai'
import sinon from 'sinon'
import * as ChatContext from '@/features/chat/context/chat-context'
import { ChatIndicator } from '@/features/chat/components/chat-indicator'

describe('ChatIndicator accessibility', function () {
  afterEach(function () {
    sinon.restore()
  })

  it('provides an accessible unread-message label', function () {
    sinon.stub(ChatContext, 'useChatContext').returns({
      unreadMessageCount: 2,
    } as any)

    const { container } = render(<ChatIndicator />)
    expect(container.querySelector('.visually-hidden')?.textContent).to.equal(
      '2 unread chat messages'
    )
  })

  it('preserves zero-count suppression', function () {
    sinon.stub(ChatContext, 'useChatContext').returns({
      unreadMessageCount: 0,
    } as any)

    const { container } = render(<ChatIndicator />)
    expect(container.firstChild).to.equal(null)
  })
})
