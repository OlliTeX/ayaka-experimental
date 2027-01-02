import { expect } from 'chai'
import { render, screen } from '@testing-library/react'
import UserNameWithColoredBadge from '../../../../../../frontend/js/features/history/components/change-list/user-name-with-colored-badge'
import MetadataUsersList from '../../../../../../frontend/js/features/history/components/change-list/metadata-users-list'
import { getUserColorClassName } from '@/shared/utils/user-colors'

const author = {
  id: ' author-id ',
  first_name: 'Ann',
  last_name: 'Author',
  email: 'ann@example.com',
} as any

describe('history user badges', function () {
  it('renders the author name and themed color dot', function () {
    const { container } = render(
      <UserNameWithColoredBadge user={author} currentUserId="other-user" />
    )

    screen.getByText('Ann Author')
    const dot = container.querySelector('.user-color-dot')
    expect(dot).to.exist
    expect(dot?.className).to.include(
      getUserColorClassName(author.id, { expression: 'theme' })
    )
  })

  it('renders the empty history system fallback with a neutral dot', function () {
    const { container } = render(
      <MetadataUsersList
        users={[]}
        origin={{ kind: 'history-resync' }}
        currentUserId="other-user"
      />
    )

    screen.getByText('Overleaf History System')
    const dot = container.querySelector('.user-color-dot')
    expect(dot).to.exist
    expect(dot?.classList.contains('user-color-neutral')).to.equal(true)
  })
})
