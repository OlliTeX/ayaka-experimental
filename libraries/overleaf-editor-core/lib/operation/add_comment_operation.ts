import Comment from '../comment.ts'
import Range from '../range.ts'
import EditOperation from './edit_operation.ts'
import DeleteCommentOperation from './delete_comment_operation.ts'
import SetCommentStateOperation from './set_comment_state_operation.ts'
import type { RawAddCommentOperation } from '../types.ts'
import {
  type CommentResolvedState,
  resolvedStateFromRaw,
  resolvedStateToRaw,
} from '../comment_resolution.ts'

import type StringFileData from '../file_data/string_file_data.ts'

/**
 * @extends EditOperation
 */
class AddCommentOperation extends EditOperation {
  commentId: string
  ranges: ReadonlyArray<Range>
  resolved: CommentResolvedState
  createdBy: string | undefined

  constructor(
    commentId: string,
    ranges: ReadonlyArray<Range>,
    resolved: CommentResolvedState = false,
    createdBy?: string
  ) {
    super()

    for (const range of ranges) {
      if (range.isEmpty()) {
        throw new Error("AddCommentOperation can't be built with empty ranges")
      }
    }

    /** @readonly */
    this.commentId = commentId

    /** @readonly */
    this.ranges = ranges

    /** @readonly */
    this.resolved = resolved

    /** @readonly */
    this.createdBy = createdBy
  }

  toJSON(): RawAddCommentOperation {
    const raw: RawAddCommentOperation = {
      commentId: this.commentId,
      ranges: this.ranges.map(range => range.toRaw()),
    }
    if (this.resolved) {
      raw.resolved = resolvedStateToRaw(this.resolved)
    }
    if (this.createdBy) {
      raw.createdBy = this.createdBy
    }
    return raw
  }

  apply(fileData: StringFileData) {
    fileData.comments.add(
      new Comment(this.commentId, this.ranges, this.resolved, this.createdBy)
    )
  }

  /**
   * @inheritdoc
   */
  invert(previousState: StringFileData): EditOperation {
    const comment = previousState.comments.getComment(this.commentId)
    if (!comment) {
      return new DeleteCommentOperation(this.commentId)
    }

    return new AddCommentOperation(
      comment.id,
      comment.ranges.slice(),
      comment.resolved,
      comment.createdBy
    )
  }

  /**
   * @inheritdoc
   */
  canBeComposedWith(other: EditOperation): boolean {
    return (
      (other instanceof AddCommentOperation &&
        this.commentId === other.commentId) ||
      (other instanceof DeleteCommentOperation &&
        this.commentId === other.commentId) ||
      (other instanceof SetCommentStateOperation &&
        this.commentId === other.commentId)
    )
  }

  /**
   * @inheritdoc
   */
  compose(other: EditOperation): EditOperation {
    if (
      other instanceof DeleteCommentOperation &&
      other.commentId === this.commentId
    ) {
      return other
    }

    if (
      other instanceof AddCommentOperation &&
      other.commentId === this.commentId
    ) {
      return other
    }

    if (
      other instanceof SetCommentStateOperation &&
      other.commentId === this.commentId
    ) {
      return new AddCommentOperation(
        this.commentId,
        this.ranges,
        other.resolved,
        this.createdBy
      )
    }

    throw new Error(
      `Trying to compose AddCommentOperation with ${other?.constructor?.name}.`
    )
  }

  /**
   * @inheritdoc
   */
  static fromJSON(raw: RawAddCommentOperation): AddCommentOperation {
    return new AddCommentOperation(
      raw.commentId,
      raw.ranges.map(Range.fromRaw),
      resolvedStateFromRaw(raw.resolved),
      raw.createdBy
    )
  }
}

export default AddCommentOperation
