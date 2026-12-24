import Comment from '../comment.ts'
import EditNoOperation from './edit_no_operation.ts'
import EditOperation from './edit_operation.ts'
import DeleteCommentOperation from './delete_comment_operation.ts'

import type { RawSetCommentStateOperation } from '../types.ts'
import {
  type CommentResolvedState,
  resolvedStateFromRaw,
  resolvedStateToRaw,
} from '../comment_resolution.ts'
import type StringFileData from '../file_data/string_file_data.ts'

/**
 * @extends EditOperation
 */
class SetCommentStateOperation extends EditOperation {
  commentId: string
  /**
   * `false` reopens the comment. `true` resolves it without saying who (the
   * old format); `{ userId, ts }` resolves it as that user at that time.
   */
  resolved: CommentResolvedState

  constructor(commentId: string, resolved: CommentResolvedState) {
    super()
    this.commentId = commentId
    this.resolved = resolved
  }

  toJSON(): RawSetCommentStateOperation {
    return {
      resolved: resolvedStateToRaw(this.resolved),
      commentId: this.commentId,
    }
  }

  apply(fileData: StringFileData) {
    const comment = fileData.comments.getComment(this.commentId)
    if (comment) {
      const newComment = new Comment(
        comment.id,
        comment.ranges,
        this.resolved,
        comment.createdBy
      )
      fileData.comments.add(newComment)
    }
  }

  invert(
    previousState: StringFileData
  ): SetCommentStateOperation | EditNoOperation {
    const comment = previousState.comments.getComment(this.commentId)
    if (!comment) {
      return new EditNoOperation()
    }

    return new SetCommentStateOperation(this.commentId, comment.resolved)
  }

  /**
   * @inheritdoc
   */
  canBeComposedWith(other: EditOperation): boolean {
    return (
      (other instanceof SetCommentStateOperation &&
        this.commentId === other.commentId) ||
      (other instanceof DeleteCommentOperation &&
        this.commentId === other.commentId)
    )
  }

  /**
   * @inheritdoc
   */
  compose(
    other: EditOperation
  ): SetCommentStateOperation | DeleteCommentOperation {
    if (
      other instanceof SetCommentStateOperation &&
      other.commentId === this.commentId
    ) {
      return other
    }

    if (
      other instanceof DeleteCommentOperation &&
      other.commentId === this.commentId
    ) {
      return other
    }

    throw new Error(
      `Trying to compose SetCommentStateOperation with ${other?.constructor?.name}.`
    )
  }

  /**
   * @inheritdoc
   */
  static fromJSON(raw: RawSetCommentStateOperation): SetCommentStateOperation {
    return new SetCommentStateOperation(
      raw.commentId,
      resolvedStateFromRaw(raw.resolved)
    )
  }
}

export default SetCommentStateOperation
