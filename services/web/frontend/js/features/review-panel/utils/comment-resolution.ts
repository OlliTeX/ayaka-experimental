import { type CommentResolvedState, isResolved } from '@overleaf/editor-core'
import { fileTreeIsInHistory } from '@/features/ide-react/editor/ot-migration-stages'

export type ResolvableComment = { resolved?: CommentResolvedState }

/**
 * Whether a comment is resolved. Where history owns the file tree the comment
 * in history is the only record, and chat's thread is not kept up to date.
 * Elsewhere, chat's thread is the record.
 */
export function isCommentResolved(
  comment: ResolvableComment | undefined,
  thread: { resolved?: boolean } | undefined
): boolean {
  return fileTreeIsInHistory()
    ? isResolved(comment?.resolved)
    : Boolean(thread?.resolved)
}
