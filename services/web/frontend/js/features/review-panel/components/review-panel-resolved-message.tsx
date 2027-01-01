import { FC, useEffect, useMemo } from 'react'
import { ReviewPanelCommentThread } from '../../../../../types/review-panel/comment-thread'
import { useTranslation } from 'react-i18next'
import { resolvedAt, resolvedBy } from '@overleaf/editor-core'
import ReviewPanelEntryUser from './review-panel-entry-user'
import { UserId } from '../../../../../types/user'
import {
  useChangesUsersContext,
  useRefreshChangesUser,
} from '@/shared/context/changes-users-context'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import { ResolvableComment } from '@/features/review-panel/utils/comment-resolution'

/**
 * Who resolved the comment, and when. Where history owns the file tree, that
 * is on the comment in history; an old comment there records neither, so only
 * the message shows. Elsewhere it is on the chat thread.
 */
const ReviewPanelResolvedMessage: FC<{
  comment: ResolvableComment
  thread: ReviewPanelCommentThread
}> = ({ comment, thread }) => {
  const { t } = useTranslation()

  return (
    <div className="review-panel-comment">
      {fileTreeIsInHistory() ? (
        <HistoryResolver comment={comment} />
      ) : (
        thread.resolved && (
          <div className="review-panel-entry-header">
            <ReviewPanelEntryUser
              user={thread.resolved_by_user}
              date={thread.resolved_at}
            />
          </div>
        )
      )}
      <div className="review-panel-comment-body review-panel-resolved-message">
        <i>{t('marked_as_resolved')}</i>
      </div>
    </div>
  )
}

const HistoryResolver: FC<{ comment: ResolvableComment }> = ({ comment }) => {
  const changesUsers = useChangesUsersContext()
  const refreshChangesUser = useRefreshChangesUser()
  const userId = resolvedBy(comment.resolved) as UserId | null
  const user = useMemo(
    () => (userId ? changesUsers?.get(userId) : undefined),
    [changesUsers, userId]
  )

  useEffect(() => {
    if (userId && changesUsers && !user) {
      refreshChangesUser?.(userId)
    }
  }, [changesUsers, refreshChangesUser, user, userId])

  if (!userId) {
    return null
  }

  return (
    <div className="review-panel-entry-header">
      <ReviewPanelEntryUser
        user={user}
        date={resolvedAt(comment.resolved) ?? undefined}
      />
    </div>
  )
}

export default ReviewPanelResolvedMessage
