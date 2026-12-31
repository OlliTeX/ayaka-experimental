import { expect, describe, it } from 'vitest'

import { AddCommentOperation, DeleteCommentOperation } from '../../index.ts'
import Comment from '../../lib/comment.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import Range from '../../lib/range.ts'

describe('DeleteCommentOperation', function () {
  it('constructs an DeleteCommentOperation fromJSON', function () {
    const op = DeleteCommentOperation.fromJSON({
      deleteComment: '123',
    })
    expect(op).to.be.instanceOf(DeleteCommentOperation)
  })

  it('should convert to JSON', function () {
    const op = new DeleteCommentOperation('123')
    expect(op.toJSON()).to.deep.equal({
      deleteComment: '123',
    })
  })

  it('should apply operation', function () {
    const fileData = new StringFileData('abc')
    const op = new DeleteCommentOperation('123')
    fileData.comments.add(new Comment('123', [new Range(0, 1)]))
    op.apply(fileData)
    expect(fileData.getComments().toRaw()).to.deep.equal([])
  })

  it('should invert operation', function () {
    const fileData = new StringFileData('abc')
    const op = new DeleteCommentOperation('123')
    fileData.comments.add(new Comment('123', [new Range(0, 1)]))
    const invertedOp = op.invert(fileData) as AddCommentOperation
    expect(invertedOp).to.be.instanceOf(AddCommentOperation)
    expect(invertedOp.commentId).to.equal('123')
    expect(invertedOp.ranges).to.deep.equal([new Range(0, 1)])
  })

  it('should not throw if comment not found', function () {
    const fileData = new StringFileData('abc')
    const op = new DeleteCommentOperation('123')
    expect(() => op.invert(fileData)).to.not.throw()
  })
})
