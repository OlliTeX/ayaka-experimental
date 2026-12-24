import DeleteCommentOperation from './delete_comment_operation.ts'

import AddCommentOperation from './add_comment_operation.ts'
import TextOperation from './text_operation.ts'
import SetCommentStateOperation from './set_comment_state_operation.ts'
import EditNoOperation from './edit_no_operation.ts'
import type EditOperation from './edit_operation.ts'
import type {
  RawTextOperation,
  RawAddCommentOperation,
  RawEditOperation,
  RawEditNoOperation,
} from '../types.ts'

import type {
  RawDeleteCommentOperation,
  RawSetCommentStateOperation,
} from '../types.ts'

class EditOperationBuilder {
  static fromJSON(raw: RawEditOperation): EditOperation {
    if (isTextOperation(raw)) {
      return TextOperation.fromJSON(raw)
    }
    if (isRawAddCommentOperation(raw)) {
      return AddCommentOperation.fromJSON(raw)
    }
    if (isRawDeleteCommentOperation(raw)) {
      return DeleteCommentOperation.fromJSON(raw)
    }
    if (isRawSetCommentStateOperation(raw)) {
      return SetCommentStateOperation.fromJSON(raw)
    }
    if (isRawEditNoOperation(raw)) {
      return EditNoOperation.fromJSON()
    }
    throw new Error('Unsupported operation in EditOperationBuilder.fromJSON')
  }

  static isValid(raw: unknown): raw is RawEditOperation {
    return (
      isTextOperation(raw) ||
      isRawAddCommentOperation(raw) ||
      isRawDeleteCommentOperation(raw) ||
      isRawSetCommentStateOperation(raw) ||
      isRawEditNoOperation(raw)
    )
  }
}

function isTextOperation(raw: unknown): raw is RawTextOperation {
  return raw !== null && typeof raw === 'object' && 'textOperation' in raw
}

function isRawAddCommentOperation(raw: unknown): raw is RawAddCommentOperation {
  return (
    raw !== null &&
    typeof raw === 'object' &&
    'commentId' in raw &&
    'ranges' in raw &&
    Array.isArray(raw.ranges)
  )
}

function isRawDeleteCommentOperation(
  raw: unknown
): raw is RawDeleteCommentOperation {
  return raw !== null && typeof raw === 'object' && 'deleteComment' in raw
}

function isRawSetCommentStateOperation(
  raw: unknown
): raw is RawSetCommentStateOperation {
  return (
    raw !== null &&
    typeof raw === 'object' &&
    'commentId' in raw &&
    'resolved' in raw &&
    (typeof raw.resolved === 'boolean' ||
      (raw.resolved !== null && typeof raw.resolved === 'object'))
  )
}

function isRawEditNoOperation(raw: unknown): raw is RawEditNoOperation {
  return raw !== null && typeof raw === 'object' && 'noOp' in raw
}

export default EditOperationBuilder
