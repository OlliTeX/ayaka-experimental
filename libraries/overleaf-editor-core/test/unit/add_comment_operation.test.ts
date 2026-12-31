import { expect, describe, it } from 'vitest'

import {
  AddCommentOperation,
  DeleteCommentOperation,
  EditOperationTransformer,
  SetCommentStateOperation,
  TextOperation,
} from '../../index.ts'
import Range from '../../lib/range.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'

describe('AddCommentOperation', function () {
  it('constructs an AddCommentOperation fromJSON', function () {
    const op = AddCommentOperation.fromJSON({
      commentId: '123',
      resolved: true,
      ranges: [{ pos: 0, length: 1 }],
    })
    expect(op).to.be.instanceOf(AddCommentOperation)
    expect(op.commentId).to.equal('123')
    expect(op.ranges[0]).to.be.instanceOf(Range)
    expect(op.resolved).to.be.true
  })

  it('constructs a collapsed AddCommentOperation fromJSON', function () {
    const op = AddCommentOperation.fromJSON({
      commentId: '123',
      resolved: true,
      ranges: [],
    })
    expect(op).to.be.instanceOf(AddCommentOperation)
    expect(op.commentId).to.equal('123')
    expect(op.ranges).to.be.deep.equal([])
    expect(op.resolved).to.be.true
  })

  it('should convert to JSON', function () {
    const op = new AddCommentOperation('123', [new Range(0, 1)])
    expect(op.toJSON()).to.deep.equal({
      commentId: '123',
      ranges: [
        {
          pos: 0,
          length: 1,
        },
      ],
    })
  })

  it('should apply operation', function () {
    const fileData = new StringFileData('abc')
    const op = new AddCommentOperation('123', [new Range(0, 1)])
    op.apply(fileData)
    expect(fileData.getComments().toRaw()).to.deep.equal([
      {
        id: '123',
        ranges: [{ pos: 0, length: 1 }],
      },
    ])
  })

  describe('invert', function () {
    it('should delete added comment', function () {
      const initialFileData = new StringFileData('abc')
      const fileData = StringFileData.fromRaw(initialFileData.toRaw())
      const op = new AddCommentOperation('123', [new Range(0, 1)])
      op.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal([
        {
          id: '123',
          ranges: [{ pos: 0, length: 1 }],
        },
      ])
      const invertedOp = op.invert(initialFileData)
      invertedOp.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal([])
    })

    it('should restore previous comment ranges', function () {
      const initialComments = [
        {
          id: '123',
          ranges: [{ pos: 0, length: 1 }],
        },
      ]

      const initialFileData = new StringFileData(
        'the quick brown fox jumps over the lazy dog',
        initialComments
      )
      const fileData = StringFileData.fromRaw(initialFileData.toRaw())
      const op = new AddCommentOperation('123', [new Range(12, 7)], true)
      op.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal([
        {
          id: '123',
          ranges: [{ pos: 12, length: 7 }],
          resolved: true,
        },
      ])

      const invertedOp = op.invert(initialFileData)
      invertedOp.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal(initialComments)
    })

    it('should restore previous comment resolution status', function () {
      const initialComments = [
        {
          id: '123',
          ranges: [{ pos: 0, length: 1 }],
        },
      ]

      const initialFileData = new StringFileData(
        'the quick brown fox jumps over the lazy dog',
        initialComments
      )
      const fileData = StringFileData.fromRaw(initialFileData.toRaw())
      const op = new AddCommentOperation('123', [new Range(0, 1)], true)
      op.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal([
        {
          id: '123',
          ranges: [{ pos: 0, length: 1 }],
          resolved: true,
        },
      ])

      const invertedOp = op.invert(initialFileData)
      invertedOp.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal(initialComments)
    })
  })

  it('should compose with DeleteCommentOperation', function () {
    const addOp = new AddCommentOperation('123', [new Range(0, 1)])
    const deleteOp = new DeleteCommentOperation('123')
    expect(addOp.canBeComposedWith(deleteOp)).to.be.true

    const composedOp = addOp.compose(deleteOp)
    expect(composedOp).to.be.instanceOf(DeleteCommentOperation)
  })

  describe('createdBy', function () {
    const USER_ID = '507f1f77bcf86cd799439011'
    const TS = new Date('2025-01-02T03:04:05.000Z')

    function fileWithComment() {
      return new StringFileData('the quick brown fox', [
        { id: '123', ranges: [{ pos: 4, length: 5 }], createdBy: USER_ID },
      ])
    }

    it('is left out of JSON when not given', function () {
      const op = new AddCommentOperation('123', [new Range(0, 1)])
      expect(op.createdBy).to.be.undefined
      expect(op.toJSON()).not.to.have.property('createdBy')
    })

    it('round-trips through JSON and into the file', function () {
      const op = AddCommentOperation.fromJSON({
        commentId: '123',
        ranges: [{ pos: 0, length: 1 }],
        createdBy: USER_ID,
      })
      expect(op.toJSON().createdBy).to.equal(USER_ID)
      const fileData = new StringFileData('abc')
      op.apply(fileData)
      expect(fileData.getComments().toRaw()).to.deep.equal([
        { id: '123', ranges: [{ pos: 0, length: 1 }], createdBy: USER_ID },
      ])
    })

    it('is kept by resolving the comment', function () {
      const fileData = fileWithComment()
      new SetCommentStateOperation('123', { userId: USER_ID, ts: TS }).apply(
        fileData
      )
      expect(fileData.getComments().getComment('123')?.createdBy).to.equal(
        USER_ID
      )
    })

    it('is kept when composed with a resolve', function () {
      const op = new AddCommentOperation(
        '123',
        [new Range(0, 1)],
        false,
        USER_ID
      ).compose(new SetCommentStateOperation('123', true))
      expect((op as AddCommentOperation).createdBy).to.equal(USER_ID)
    })

    it('is restored by inverting a delete', function () {
      const initial = fileWithComment()
      const fileData = StringFileData.fromRaw(initial.toRaw())
      const op = new DeleteCommentOperation('123')
      op.apply(fileData)
      op.invert(initial).apply(fileData)
      expect(fileData.getComments().getComment('123')?.createdBy).to.equal(
        USER_ID
      )
    })

    it('is restored by inverting a re-add', function () {
      const initial = fileWithComment()
      const op = new AddCommentOperation('123', [new Range(0, 3)])
      const inverted = op.invert(initial) as AddCommentOperation
      expect(inverted.createdBy).to.equal(USER_ID)
    })

    it('is kept by moving the comment with text', function () {
      const fileData = fileWithComment()
      new TextOperation().insert('a ').retain(19).apply(fileData)
      const comment = fileData.getComments().getComment('123')
      expect(comment?.ranges[0].pos).to.equal(6)
      expect(comment?.createdBy).to.equal(USER_ID)
    })

    it('is kept by transforming against text and a resolve', function () {
      const add = new AddCommentOperation(
        '123',
        [new Range(4, 5)],
        false,
        USER_ID
      )
      const [, moved] = EditOperationTransformer.transform(
        new TextOperation().insert('a ').retain(19),
        add
      )
      expect((moved as AddCommentOperation).createdBy).to.equal(USER_ID)

      const [resolvedAdd] = EditOperationTransformer.transform(
        add,
        new SetCommentStateOperation('123', true)
      )
      expect((resolvedAdd as AddCommentOperation).createdBy).to.equal(USER_ID)
    })
  })
})
