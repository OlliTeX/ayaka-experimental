import EditNoOperation from './edit_no_operation.ts'
import EditOperation from './edit_operation.ts'
import AddCommentOperation from './add_comment_operation.ts'
import type StringFileData from '../file_data/string_file_data.ts'
import type { RawDeleteCommentOperation } from '../types.ts'

/**
 * @extends EditOperation
 */
class DeleteCommentOperation extends EditOperation {
  commentId: string

  constructor(commentId: string) {
    super()
    this.commentId = commentId
  }

  /**
   * @inheritdoc
   */
  toJSON(): RawDeleteCommentOperation {
    return {
      deleteComment: this.commentId,
    }
  }

  /**
   * @inheritdoc
   */
  apply(fileData: StringFileData) {
    fileData.comments.delete(this.commentId)
  }

  /**
   * @inheritdoc
   */
  invert(previousState: StringFileData): AddCommentOperation | EditNoOperation {
    const comment = previousState.comments.getComment(this.commentId)
    if (!comment) {
      return new EditNoOperation()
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
  static fromJSON(raw: RawDeleteCommentOperation): DeleteCommentOperation {
    return new DeleteCommentOperation(raw.deleteComment)
  }
}

export default DeleteCommentOperation
