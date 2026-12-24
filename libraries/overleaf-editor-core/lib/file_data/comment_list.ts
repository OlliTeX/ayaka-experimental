import Comment from '../comment.ts'
import type { CommentRawData } from '../types.ts'
import type Range from '../range.ts'

class CommentList {
  comments: Map<string, Comment>

  constructor(comments: Comment[]) {
    this.comments = new Map(comments.map(comment => [comment.id, comment]))
  }

  [Symbol.iterator](): IterableIterator<Comment> {
    return this.comments.values()
  }

  /**
   * Returns the contents of this list in an array
   */
  toArray(): Comment[] {
    return Array.from(this)
  }

  /**
   * Return the length of the comment list
   */
  get length(): number {
    return this.comments.size
  }

  /**
   * Return the raw version of the comment list
   */
  toRaw(): CommentRawData[] {
    const raw: CommentRawData[] = []
    for (const comment of this.comments.values()) {
      raw.push(comment.toRaw())
    }
    return raw
  }

  getComment(id: string): Comment | undefined {
    return this.comments.get(id)
  }

  add(newComment: Comment) {
    this.comments.set(newComment.id, newComment)
  }

  delete(id: string) {
    return this.comments.delete(id)
  }

  static fromRaw(rawComments: CommentRawData[]) {
    return new CommentList(rawComments.map(Comment.fromRaw))
  }

  applyInsert(
    range: Range,
    opts: { commentIds?: string[] } = { commentIds: [] }
  ) {
    if (!opts.commentIds) {
      opts.commentIds = []
    }
    for (const [commentId, comment] of this.comments) {
      const commentAfterInsert = comment.applyInsert(
        range.pos,
        range.length,
        opts.commentIds.includes(commentId)
      )
      this.comments.set(commentId, commentAfterInsert)
    }
  }

  applyDelete(range: Range) {
    for (const [commentId, comment] of this.comments) {
      const commentAfterDelete = comment.applyDelete(range)
      this.comments.set(commentId, commentAfterDelete)
    }
  }

  idsCoveringRange(range: Range): string[] {
    return Array.from(this.comments.entries())
      .filter(([, comment]) => comment.ranges.some(r => r.contains(range)))
      .map(([id]) => id)
  }
}

export default CommentList
