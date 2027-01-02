import { expect } from 'chai'
import fetchMock from 'fetch-mock'
import { render, screen, waitFor } from '@testing-library/react'
import { ReviewPanelChangeUser } from '@/features/review-panel/components/review-panel-change-user'
import { EditorProviders, USER_ID } from '../../../helpers/editor-providers'
import { Change } from '../../../../../types/change'
import { UserId } from '@ol-types/user'
import { formatTimeBasedOnYear } from '@/shared/utils/format-date'

const CHANGES_USERS_ROUTE = 'changes-users'

const ann = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaa' as UserId,
  email: 'ann@example.com',
  first_name: 'Ann',
  last_name: 'Author'
}

function changeBy(userId: UserId, id = 'change-1', ts = new Date()): Change {
  return {
    id,
    op: { p: 0, i: 'text' },
    metadata: { user_id: userId, ts }
  }
}

// Each call to /changes/users returns the next response, then repeats the last one.
function mockChangesUsers(responses: object[][]) {
  fetchMock.get(
    'express:/project/:projectId/changes/users',
    () => (responses.length > 1 ? responses.shift() : responses[0]),
    { name: CHANGES_USERS_ROUTE }
  )
}

function changesUsersCalls() {
  return fetchMock.callHistory.calls(CHANGES_USERS_ROUTE).length
}

describe('<ReviewPanelChangeUser />', function () {
  beforeEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  afterEach(function () {
    fetchMock.removeRoutes().clearHistory()
  })

  it('resolves an author missing from the initial response by fetching again', async function () {
    mockChangesUsers([[], [ann]])

    render(
      <EditorProviders>
        <ReviewPanelChangeUser change={changeBy(ann.id)} />
      </EditorProviders>
    )

    await screen.findByText('Ann Author')
    expect(changesUsersCalls()).to.equal(2)
  })

  it('fetches at most once more for an author the server does not know', async function () {
    mockChangesUsers([[]])

    render(
      <EditorProviders>
        <ReviewPanelChangeUser change={changeBy(ann.id)} />
        <ReviewPanelChangeUser change={changeBy(ann.id, 'change-2')} />
      </EditorProviders>
    )

    await waitFor(() => expect(changesUsersCalls()).to.equal(2))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(changesUsersCalls()).to.equal(2)
    expect(screen.getAllByText('Deleted user')).to.have.length(2)
  })

  it('does not fetch as a restricted token member', async function () {
    mockChangesUsers([[ann]])

    render(
      <EditorProviders isRestrictedTokenMember>
        <ReviewPanelChangeUser change={changeBy(ann.id)} />
      </EditorProviders>
    )

    await screen.findByText('Deleted user')
    expect(changesUsersCalls()).to.equal(0)
  })

  it("shows the current user's own changes without fetching again", async function () {
    mockChangesUsers([[]])

    render(
      <EditorProviders>
        <ReviewPanelChangeUser change={changeBy(USER_ID)} />
      </EditorProviders>
    )

    await screen.findByText('testuser')
    await waitFor(() => expect(changesUsersCalls()).to.equal(1))
  })

  it('renders the change timestamp with the author', async function () {
    const date = new Date('2024-11-20T16:45:00.000Z')
    mockChangesUsers([[ann]])

    render(
      <EditorProviders>
        <ReviewPanelChangeUser change={changeBy(ann.id, 'change-date', date)} />
      </EditorProviders>
    )

    await screen.findByText('Ann Author')
    expect(
      document.querySelector('.review-panel-entry-time')?.textContent
    ).to.equal(formatTimeBasedOnYear(date, { short: true }))
  })
})
