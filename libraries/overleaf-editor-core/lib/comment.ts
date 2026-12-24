import { RetainOp, InsertOp, RemoveOp } from './operation/scan_op.ts'

import Range from './range.ts'
import type { CommentRawData } from './types.ts'
import type TextOperation from './operation/text_operation.ts'
import {
  type CommentResolvedState,
  resolvedStateFromRaw,
  resolvedStateToRaw,
} from './comment_resolution.ts'

class Comment {
  id: string

  /**
   * @readonly
   */
  ranges: ReadonlyArray<Range> = []

  /**
   * `false` when open, `true` when resolved by an unknown user (old format),
   * or who resolved it and when.
   *
   * @readonly
   */
  resolved: CommentResolvedState = false

  /**
   * The id of the user who opened the comment; only recorded where history
   * owns the file tree.
   *
   * @readonly
   */
  createdBy: string | undefined

  constructor(
    id: string,
    ranges: ReadonlyArray<Range>,
    resolved: CommentResolvedState = false,
    createdBy?: string
  ) {
    this.id = id
    this.resolved = resolved
    this.createdBy = createdBy
    this.ranges = this.mergeRanges(ranges)
  }

  applyInsert(
    cursor: number,
    length: number,
    extendComment: boolean = false
  ): Comment {
    let existingRangeExtended = false
    const newRanges: Range[] = []

    for (const commentRange of this.ranges) {
      if (cursor === commentRange.end) {
        // insert right after the comment
        if (extendComment) {
          newRanges.push(commentRange.extendBy(length))
          existingRangeExtended = true
        } else {
          newRanges.push(commentRange)
        }
      } else if (cursor === commentRange.start) {
        // insert at the start of the comment
        if (extendComment) {
          newRanges.push(commentRange.extendBy(length))
          existingRangeExtended = true
        } else {
          newRanges.push(commentRange.moveBy(length))
        }
      } else if (commentRange.startIsAfter(cursor)) {
        // insert before the comment
        newRanges.push(commentRange.moveBy(length))
      } else if (commentRange.containsCursor(cursor)) {
        // insert is inside the comment
        if (extendComment) {
          newRanges.push(commentRange.extendBy(length))
          existingRangeExtended = true
        } else {
          const [rangeUpToCursor, , rangeAfterCursor] = commentRange.insertAt(
            cursor,
            length
          )

          // use current commentRange for the part before the cursor
          newRanges.push(new Range(commentRange.pos, rangeUpToCursor.length))
          // add the part after the cursor as a new range
          newRanges.push(rangeAfterCursor)
        }
      } else {
        // insert is after the comment
        newRanges.push(commentRange)
      }
    }

    // if the insert is not inside any range, add a new range
    if (extendComment && !existingRangeExtended) {
      newRanges.push(new Range(cursor, length))
    }

    return new Comment(this.id, newRanges, this.resolved, this.createdBy)
  }

  applyDelete(deletedRange: Range): Comment {
    const newRanges: Range[] = []

    for (const commentRange of this.ranges) {
      if (commentRange.overlaps(deletedRange)) {
        newRanges.push(commentRange.subtract(deletedRange))
      } else if (commentRange.startsAfter(deletedRange)) {
        newRanges.push(commentRange.moveBy(-deletedRange.length))
      } else {
        newRanges.push(commentRange)
      }
    }

    return new Comment(this.id, newRanges, this.resolved, this.createdBy)
  }

  applyTextOperation(operation: TextOperation, commentId: string): Comment {
    let comment: Comment = this
    let cursor = 0
    for (const op of operation.ops) {
      if (op instanceof RetainOp) {
        cursor += op.length
      } else if (op instanceof InsertOp) {
        comment = comment.applyInsert(
          cursor,
          op.insertion.length,
          op.commentIds?.includes(commentId)
        )
        cursor += op.insertion.length
      } else if (op instanceof RemoveOp) {
        comment = comment.applyDelete(new Range(cursor, op.length))
      }
    }
    return comment
  }

  isEmpty() {
    return this.ranges.length === 0
  }

  toRaw(): CommentRawData {
    const raw: CommentRawData = {
      id: this.id,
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

  mergeRanges(ranges: ReadonlyArray<Range>): ReadonlyArray<Range> {
    const mergedRanges: Range[] = []

    const sortedRanges = [...ranges].sort((a, b) => a.start - b.start)
    for (const range of sortedRanges) {
      if (range.isEmpty()) {
        continue
      }
      const lastMerged = mergedRanges[mergedRanges.length - 1]
      if (lastMerged?.overlaps(range)) {
        throw new Error('Ranges cannot overlap')
      }
      if (range.isEmpty()) {
        throw new Error('Comment range cannot be empty')
      }
      if (lastMerged?.canMerge(range)) {
        mergedRanges[mergedRanges.length - 1] = lastMerged.merge(range)
      } else {
        mergedRanges.push(range)
      }
    }

    return mergedRanges
  }

  static fromRaw(rawComment: CommentRawData): Comment {
    return new Comment(
      rawComment.id,
      rawComment.ranges.map(range => Range.fromRaw(range)),
      resolvedStateFromRaw(rawComment.resolved),
      rawComment.createdBy
    )
  }
}

export default Comment
