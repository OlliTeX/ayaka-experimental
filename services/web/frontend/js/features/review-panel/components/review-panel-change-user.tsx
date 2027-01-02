import { memo, useEffect, useMemo } from 'react'
import {
  useChangesUsersContext,
  useRefreshChangesUser
} from '@/shared/context/changes-users-context'
import { Change } from '../../../../../types/change'
import ReviewPanelEntryUser from './review-panel-entry-user'

export const ReviewPanelChangeUser = memo<{ change: Change }>(({ change }) => {
  const changesUsers = useChangesUsersContext()
  const refreshChangesUser = useRefreshChangesUser()
  const userId = change.metadata?.user_id
  const user = useMemo(
    () => (userId ? changesUsers?.get(userId) : undefined),
    [changesUsers, userId]
  )

  useEffect(() => {
    if (userId && changesUsers && !user) {
      refreshChangesUser?.(userId)
    }
  }, [changesUsers, refreshChangesUser, user, userId])

  return <ReviewPanelEntryUser user={user} date={change.metadata?.ts} />
})
ReviewPanelChangeUser.displayName = 'ReviewPanelChangeUser'
