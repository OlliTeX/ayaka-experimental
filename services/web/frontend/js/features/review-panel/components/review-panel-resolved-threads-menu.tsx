import React, { FC, useMemo } from 'react'
import { useThreadsContext } from '../context/threads-context'
import { useTranslation } from 'react-i18next'
import { ReviewPanelResolvedThread } from './review-panel-resolved-thread'
import useProjectRanges, { projectRangesKey } from '../hooks/use-project-ranges'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { ThreadId } from '../../../../../types/review-panel/review-panel'
import LoadingSpinner from '@/shared/components/loading-spinner'
import OLBadge from '@/shared/components/ol/ol-badge'
import { resolvedAt } from '@overleaf/editor-core'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'
import {
  isCommentResolved,
  type ResolvableComment,
} from '@/features/review-panel/utils/comment-resolution'
import { Ranges } from '../context/ranges-context'

/**
 * When the comment was resolved, as ms since the epoch: from the comment in
 * history where it says, otherwise from the chat thread, which only knows
 * where history doesn't own the file tree.
 */
function resolvedAtOf(
  comment: ResolvableComment | undefined,
  thread: { resolved_at?: string }
): number | null {
  const fromComment = resolvedAt(comment?.resolved)
  if (fromComment) return fromComment.getTime()
  if (fileTreeIsInHistory()) return null
  return thread.resolved_at ? Date.parse(thread.resolved_at) : null
}

export const ReviewPanelResolvedThreadsMenu: FC = () => {
  const { t } = useTranslation()
  const threads = useThreadsContext()
  const { docs } = useFileTreeData()

  const { projectRanges, loading } = useProjectRanges()

  const docForThread = useMemo(() => {
    const docForThread = new Map<string, { id: string; name: string }>()

    for (const [key, ranges] of projectRanges?.entries() ?? []) {
      // history-ot keys project ranges by pathname, sharejs-text-ot by doc id
      const matchingDoc = docs?.find(doc => projectRangesKey(doc) === key)
      if (matchingDoc !== undefined) {
        for (const comment of ranges.comments) {
          const threadId = comment.op.t
          docForThread.set(threadId, {
            id: matchingDoc.doc.id,
            name: matchingDoc.doc.name,
          })
        }
      }
    }

    return docForThread
  }, [docs, projectRanges])

  const allComments = useMemo(() => {
    const allComments = new Map<string, Ranges['comments'][number]>()

    for (const [_, ranges] of projectRanges?.entries() ?? []) {
      for (const comment of ranges.comments) {
        allComments.set(comment.op.t, comment)
      }
    }

    return allComments
  }, [projectRanges])

  const resolvedThreads = useMemo(() => {
    if (!threads) {
      return []
    }

    const allResolvedThreads = []
    for (const [id, thread] of Object.entries(threads)) {
      const comment = allComments.get(id)
      if (
        comment &&
        docForThread.has(id) &&
        isCommentResolved(comment, thread)
      ) {
        allResolvedThreads.push({
          thread,
          id,
          resolvedAt: resolvedAtOf(comment, thread),
        })
      }
    }
    // newest first; those with no date, as old history-ot comments have, last
    allResolvedThreads.sort((a, b) => {
      if (a.resolvedAt == null || b.resolvedAt == null) {
        return a.resolvedAt == null ? (b.resolvedAt == null ? 0 : 1) : -1
      }
      return b.resolvedAt - a.resolvedAt
    })

    return allResolvedThreads
  }, [threads, allComments, docForThread])

  if (loading) {
    return <LoadingSpinner className="ms-auto me-auto" />
  }

  if (!resolvedThreads.length) {
    return (
      <div className="review-panel-resolved-comments-empty">
        {t('no_resolved_comments')}
      </div>
    )
  }

  return (
    <>
      <div className="review-panel-resolved-comments-header">
        <div className="review-panel-resolved-comments-label">
          {t('resolved_comments')}
        </div>
        <OLBadge
          bg="light"
          text="dark"
          className="review-panel-resolved-comments-count"
        >
          {resolvedThreads.length}
        </OLBadge>
      </div>
      {resolvedThreads.map(thread => {
        const comment = allComments.get(thread.id)
        const doc = docForThread.get(thread.id)
        if (!comment || !doc) {
          return null
        }

        return (
          <ReviewPanelResolvedThread
            key={thread.id}
            id={thread.id as ThreadId}
            comment={comment}
            docId={doc.id}
            docName={doc.name}
          />
        )
      })}
    </>
  )
}
