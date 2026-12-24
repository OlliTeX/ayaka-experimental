import Comment from '../comment.ts'
import EditNoOperation from './edit_no_operation.ts'
import TextOperation from './text_operation.ts'
import AddCommentOperation from './add_comment_operation.ts'
import DeleteCommentOperation from './delete_comment_operation.ts'
import SetCommentStateOperation from './set_comment_state_operation.ts'
import type EditOperation from './edit_operation.ts'
import {
  isResolved,
  pickResolution,
  resolvedStatesEqual,
} from '../comment_resolution.ts'

class EditOperationTransformer {
  /**
   * Transform two edit operations against each other.
   */
  static transform(
    a: EditOperation,
    b: EditOperation
  ): [EditOperation, EditOperation] {
    if (a instanceof EditNoOperation || b instanceof EditNoOperation) {
      return [a, b]
    }

    const transformers = [
      createTransformer(TextOperation, TextOperation, TextOperation.transform),
      createTransformer(TextOperation, DeleteCommentOperation, noConflict),
      createTransformer(TextOperation, SetCommentStateOperation, noConflict),
      createTransformer(TextOperation, AddCommentOperation, (a, b) => {
        // apply the text operation to the comment
        const originalComment = new Comment(
          b.commentId,
          b.ranges,
          b.resolved,
          b.createdBy
        )
        const movedComment = originalComment.applyTextOperation(a, b.commentId)
        return [
          a,
          new AddCommentOperation(
            movedComment.id,
            movedComment.ranges,
            movedComment.resolved,
            movedComment.createdBy
          ),
        ]
      }),
      createTransformer(AddCommentOperation, AddCommentOperation, (a, b) => {
        if (a.commentId === b.commentId) {
          return [new EditNoOperation(), b]
        }
        return [a, b]
      }),
      createTransformer(AddCommentOperation, DeleteCommentOperation, (a, b) => {
        if (a.commentId === b.commentId) {
          // delete wins
          return [new EditNoOperation(), b]
        }
        return [a, b]
      }),
      createTransformer(
        AddCommentOperation,
        SetCommentStateOperation,
        (a, b) => {
          if (a.commentId === b.commentId) {
            const newA = new AddCommentOperation(
              a.commentId,
              a.ranges,
              b.resolved,
              a.createdBy
            )
            return [newA, b]
          }
          return [a, b]
        }
      ),
      createTransformer(
        DeleteCommentOperation,
        DeleteCommentOperation,
        (a, b) => {
          if (a.commentId === b.commentId) {
            // if both operations delete the same comment, we can ignore both
            return [new EditNoOperation(), new EditNoOperation()]
          }
          return [a, b]
        }
      ),
      createTransformer(
        DeleteCommentOperation,
        SetCommentStateOperation,
        (a, b) => {
          if (a.commentId === b.commentId) {
            // delete wins
            return [a, new EditNoOperation()]
          }
          return [a, b]
        }
      ),
      createTransformer(
        SetCommentStateOperation,
        SetCommentStateOperation,
        (a, b) => {
          if (a.commentId !== b.commentId) {
            return [a, b]
          }

          if (resolvedStatesEqual(a.resolved, b.resolved)) {
            return [new EditNoOperation(), new EditNoOperation()]
          }

          // reopening wins
          if (!isResolved(a.resolved)) {
            return [a, new EditNoOperation()]
          }
          if (!isResolved(b.resolved)) {
            return [new EditNoOperation(), b]
          }

          // both resolve, with different resolvers or times: keep one, so
          // both sides end up with the same resolution
          if (pickResolution(a.resolved, b.resolved) === 'a') {
            return [a, new EditNoOperation()]
          } else {
            return [new EditNoOperation(), b]
          }
        }
      ),
    ]

    for (const transformer of transformers) {
      const result = transformer(a, b)
      if (result) {
        return result
      }
    }

    throw new Error(
      `Transform not implemented for ${a.constructor.name}￮${b.constructor.name}`
    )
  }

  /**
   * Transform each operation in `as` against each operation in `bs`, priming
   * both lists in place.
   * @param as - modified in place
   * @param bs - modified in place
   */
  static transformMultiple(as: EditOperation[], bs: EditOperation[]) {
    for (let i = 0; i < as.length; ++i) {
      for (let j = 0; j < bs.length; ++j) {
        const [aPrime, bPrime] = EditOperationTransformer.transform(
          as[i],
          bs[j]
        )
        as[i] = aPrime
        bs[j] = bPrime
      }
    }
  }
}

function createTransformer<X extends EditOperation, Y extends EditOperation>(
  ClassA: new (...args: any[]) => X,
  ClassB: new (...args: any[]) => Y,
  transformer: (a: X, b: Y) => [EditOperation, EditOperation]
): (
  a: EditOperation,
  b: EditOperation
) => [EditOperation, EditOperation] | false {
  return (a, b) => {
    if (a instanceof ClassA && b instanceof ClassB) {
      return transformer(a, b)
    }
    if (b instanceof ClassA && a instanceof ClassB) {
      const [bPrime, aPrime] = transformer(b, a)
      return [aPrime, bPrime]
    }
    return false
  }
}

function noConflict(
  a: EditOperation,
  b: EditOperation
): [EditOperation, EditOperation] {
  return [a, b]
}

export default EditOperationTransformer
