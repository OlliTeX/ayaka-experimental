import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import ReviewPanelResolvedMessage from '@/features/review-panel/components/review-panel-resolved-message'
import { ChangesUsersContext } from '@/shared/context/changes-users-context'

const chatUser = {
  id: 'user-chat',
  email: 'chat@example.com',
  first_name: 'Chat',
  last_name: 'User',
  name: 'Chat User',
  avatar_text: 'C',
  hue: 180,
}
const historyUser = {
  id: 'user-history',
  email: 'history@example.com',
  first_name: 'History',
  last_name: 'User',
}

function renderResolvedMessage({
  history,
  commentResolved,
}: {
  history: boolean
  commentResolved: any
}) {
  window.metaAttributesCache.set('ol-otMigrationStage', history ? 11 : 0)
  return render(
    <ChangesUsersContext.Provider
      value={new Map([[historyUser.id, historyUser]])}
    >
      <ReviewPanelResolvedMessage
        comment={{ resolved: commentResolved }}
        thread={
          {
            resolved: true,
            resolved_by_user: chatUser,
            resolved_at: '2025-01-02T00:00:00.000Z',
            messages: [],
          } as any
        }
      />
    </ChangesUsersContext.Provider>
  )
}

describe('ReviewPanelResolvedMessage', function () {
  it('uses the chat resolver outside history', function () {
    renderResolvedMessage({
      history: false,
      commentResolved: { userId: historyUser.id, ts: new Date('2025-01-03') },
    })

    expect(screen.getByText('Chat User')).to.exist
    expect(screen.queryByText('History User')).to.not.exist
    expect(screen.getByText(/marked as resolved/i)).to.exist
  })

  it('uses the comment resolver and timestamp in history', function () {
    renderResolvedMessage({
      history: true,
      commentResolved: {
        userId: historyUser.id,
        ts: new Date('2025-01-03T00:00:00.000Z'),
      },
    })

    expect(screen.getByText('History User')).to.exist
    expect(screen.queryByText('Chat User')).to.not.exist
    expect(screen.getByText(/marked as resolved/i)).to.exist
  })
})
