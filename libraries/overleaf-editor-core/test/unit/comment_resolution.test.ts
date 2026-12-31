import { expect, describe, it } from 'vitest'
import Comment from '../../lib/comment.ts'
import Range from '../../lib/range.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import File from '../../lib/file.ts'
import AddCommentOperation from '../../lib/operation/add_comment_operation.ts'
import SetCommentStateOperation from '../../lib/operation/set_comment_state_operation.ts'
import DeleteCommentOperation from '../../lib/operation/delete_comment_operation.ts'
import EditNoOperation from '../../lib/operation/edit_no_operation.ts'
import EditOperationBuilder from '../../lib/operation/edit_operation_builder.ts'
import EditOperationTransformer from '../../lib/operation/edit_operation_transformer.ts'
import TextOperation from '../../lib/operation/text_operation.ts'
import Operation from '../../lib/operation/index.ts'
import AddFileOperation from '../../lib/operation/add_file_operation.ts'
import { buildRestoreEditOperations } from '../../lib/restore_edit_operations.ts'
import {
  buildAddRestoredFileOperations,
  buildRestoreFileOperations,
} from '../../lib/build_restore_operations.ts'
import Snapshot from '../../lib/snapshot.ts'
import {
  isResolved,
  pickResolution,
  resolvedAt,
  resolvedBy,
  resolvedStatesEqual,
  type CommentResolution,
  type CommentResolvedState,
} from '../../lib/comment_resolution.ts'
import * as schemas from '../../lib/schemas.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'
import type EditOperation from '../../lib/operation/edit_operation.ts'
import type { CommentRawData } from '../../lib/types.ts'

const ALICE = 'a'.repeat(24)
const BOB = 'b'.repeat(24)
const COMMENT = 'c'.repeat(24)
const TS = '2026-01-01T00:00:00.000Z'
const LATER = '2026-02-02T00:00:00.000Z'

function by(userId: string, ts: string = TS): CommentResolution {
  return { userId, ts: new Date(ts) }
}

describe('comment resolution', function () {
  describe('helpers', function () {
    it('reads each form', function () {
      expect(isResolved(false)).to.equal(false)
      expect(isResolved(true)).to.equal(true)
      expect(isResolved(by(ALICE))).to.equal(true)
      expect(resolvedBy(true)).to.equal(null)
      expect(resolvedBy(by(ALICE))).to.equal(ALICE)
      expect(resolvedAt(false)).to.equal(null)
      expect(resolvedAt({ userId: ALICE, ts: TS })).to.deep.equal(new Date(TS))
    })

    it('compares objects by value', function () {
      expect(resolvedStatesEqual(by(ALICE), by(ALICE))).to.equal(true)
      expect(
        resolvedStatesEqual(by(ALICE), { userId: ALICE, ts: TS })
      ).to.equal(true)
      expect(resolvedStatesEqual(by(ALICE), by(BOB))).to.equal(false)
      expect(resolvedStatesEqual(by(ALICE), by(ALICE, LATER))).to.equal(false)
      expect(resolvedStatesEqual(by(ALICE), true)).to.equal(false)
      expect(resolvedStatesEqual(true, true)).to.equal(true)
      expect(resolvedStatesEqual(false, undefined)).to.equal(true)
    })

    it('picks the earlier, then the smaller user, then the one with metadata', function () {
      expect(pickResolution(by(BOB, TS), by(ALICE, LATER))).to.equal('a')
      expect(pickResolution(by(BOB), by(ALICE))).to.equal('b')
      expect(pickResolution(true, by(ALICE))).to.equal('b')
      expect(pickResolution(by(ALICE), true)).to.equal('a')
    })
  })

  describe('Comment', function () {
    const forms: Array<[string, CommentRawData]> = [
      ['open', { id: COMMENT, ranges: [{ pos: 0, length: 3 }] }],
      [
        'old-format resolved',
        { id: COMMENT, ranges: [{ pos: 0, length: 3 }], resolved: true },
      ],
      [
        'resolved by a user',
        {
          id: COMMENT,
          ranges: [{ pos: 0, length: 3 }],
          resolved: { userId: ALICE, ts: TS },
        },
      ],
    ]
    for (const [name, raw] of forms) {
      it(`round-trips ${name}`, function () {
        expect(Comment.fromRaw(raw).toRaw()).to.deep.equal(raw)
      })
    }

    it('keeps the resolution when the ranges move', function () {
      const comment = new Comment(COMMENT, [new Range(5, 3)], by(ALICE))
      expect(comment.applyInsert(0, 2).resolved).to.deep.equal(by(ALICE))
      expect(comment.applyDelete(new Range(0, 2)).resolved).to.deep.equal(
        by(ALICE)
      )
    })
  })

  describe('schemas', function () {
    it('accepts each form on a comment', function () {
      for (const resolved of [
        undefined,
        false,
        true,
        { userId: ALICE, ts: TS },
      ]) {
        expect(
          schemas.rawComment.safeParse({ id: COMMENT, ranges: [], resolved })
            .success
        ).to.equal(true)
      }
    })

    it('rejects a malformed resolution', function () {
      for (const resolved of [
        { userId: 'not-an-id', ts: TS },
        { userId: ALICE },
        { userId: ALICE, ts: 'yesterday' },
        { userId: ALICE, ts: TS, extra: 1 },
      ]) {
        expect(
          schemas.rawSetCommentStateOperation.safeParse({
            commentId: COMMENT,
            resolved,
          }).success
        ).to.equal(false)
      }
    })

    it('accepts the object on both comment operations', function () {
      const resolved = { userId: ALICE, ts: TS }
      expect(
        schemas.rawEditOperation.safeParse({ commentId: COMMENT, resolved })
          .success
      ).to.equal(true)
      expect(
        schemas.rawEditOperation.safeParse({
          commentId: COMMENT,
          ranges: [{ pos: 0, length: 1 }],
          resolved,
        }).success
      ).to.equal(true)
    })
  })

  describe('operations', function () {
    function fileWith(resolved: CommentResolvedState = false) {
      const fileData = new StringFileData('hello world')
      fileData.comments.add(new Comment(COMMENT, [new Range(0, 5)], resolved))
      return fileData
    }

    it('round-trips SetCommentStateOperation through JSON', function () {
      const op = new SetCommentStateOperation(COMMENT, by(ALICE))
      const raw = op.toJSON()
      expect(raw).to.deep.equal({
        commentId: COMMENT,
        resolved: { userId: ALICE, ts: TS },
      })
      const parsed = EditOperationBuilder.fromJSON(raw)
      expect(parsed).to.be.an.instanceof(SetCommentStateOperation)
      expect((parsed as SetCommentStateOperation).resolved).to.deep.equal(
        by(ALICE)
      )
    })

    it('round-trips AddCommentOperation through JSON', function () {
      const op = new AddCommentOperation(COMMENT, [new Range(0, 5)], by(ALICE))
      const parsed = EditOperationBuilder.fromJSON(op.toJSON())
      expect(parsed).to.be.an.instanceof(AddCommentOperation)
      expect((parsed as AddCommentOperation).resolved).to.deep.equal(by(ALICE))
    })

    it('applies and inverts SetCommentStateOperation', function () {
      const fileData = fileWith(by(ALICE))
      const op = new SetCommentStateOperation(COMMENT, false)
      const inverse = op.invert(fileData) as SetCommentStateOperation
      fileData.edit(op)
      expect(fileData.comments.getComment(COMMENT)!.resolved).to.equal(false)
      fileData.edit(inverse)
      expect(fileData.comments.getComment(COMMENT)!.resolved).to.deep.equal(
        by(ALICE)
      )
    })

    it('inverts a delete back to the same resolution', function () {
      const fileData = fileWith(by(ALICE))
      const inverse = new DeleteCommentOperation(COMMENT).invert(
        fileData
      ) as AddCommentOperation
      expect(inverse.resolved).to.deep.equal(by(ALICE))
    })

    it('takes the resolution of a SetCommentStateOperation it composes with', function () {
      const add = new AddCommentOperation(COMMENT, [new Range(0, 5)])
      const composed = add.compose(
        new SetCommentStateOperation(COMMENT, by(ALICE))
      ) as AddCommentOperation
      expect(composed.resolved).to.deep.equal(by(ALICE))
    })
  })

  describe('transform', function () {
    function converge(
      a: EditOperation,
      b: EditOperation
    ): CommentResolvedState {
      const [aPrime, bPrime] = EditOperationTransformer.transform(a, b)
      const left = new StringFileData('hello world')
      left.comments.add(new Comment(COMMENT, [new Range(0, 5)]))
      const right = StringFileData.fromRaw(left.toRaw())
      left.edit(a)
      left.edit(bPrime)
      right.edit(b)
      right.edit(aPrime)
      const l = left.comments.getComment(COMMENT)!.resolved
      const r = right.comments.getComment(COMMENT)!.resolved
      expect(resolvedStatesEqual(l, r)).to.equal(true)
      return l
    }

    function set(resolved: CommentResolvedState) {
      return new SetCommentStateOperation(COMMENT, resolved)
    }

    it('makes both sides no-ops when they agree', function () {
      const [a, b] = EditOperationTransformer.transform(
        set(by(ALICE)),
        set(by(ALICE))
      )
      expect(a).to.be.an.instanceof(EditNoOperation)
      expect(b).to.be.an.instanceof(EditNoOperation)
    })

    it('lets a reopen win', function () {
      expect(converge(set(false), set(by(ALICE)))).to.equal(false)
      expect(converge(set(by(ALICE)), set(false))).to.equal(false)
    })

    it('keeps the earlier of two resolves, whichever side it is on', function () {
      expect(converge(set(by(BOB, TS)), set(by(ALICE, LATER)))).to.deep.equal(
        by(BOB, TS)
      )
      expect(converge(set(by(ALICE, LATER)), set(by(BOB, TS)))).to.deep.equal(
        by(BOB, TS)
      )
    })

    it('breaks a tie on the smaller user id', function () {
      expect(converge(set(by(BOB)), set(by(ALICE)))).to.deep.equal(by(ALICE))
      expect(converge(set(by(ALICE)), set(by(BOB)))).to.deep.equal(by(ALICE))
    })

    it('prefers a resolve with metadata over the old format', function () {
      expect(converge(set(true), set(by(ALICE)))).to.deep.equal(by(ALICE))
      expect(converge(set(by(ALICE)), set(true))).to.deep.equal(by(ALICE))
    })

    it('carries the resolution through a text operation', function () {
      const add = new AddCommentOperation(COMMENT, [new Range(0, 5)], by(ALICE))
      const [, addPrime] = EditOperationTransformer.transform(
        new TextOperation().insert('xx').retain(11),
        add
      )
      expect((addPrime as AddCommentOperation).resolved).to.deep.equal(
        by(ALICE)
      )
    })
  })

  describe('restores', function () {
    const legacyResolution = by(ALICE, LATER)

    function data(resolved: CommentResolvedState) {
      const fileData = new StringFileData('hello world')
      fileData.comments.add(new Comment(COMMENT, [new Range(0, 5)], resolved))
      return fileData
    }

    it('stamps an old-format comment it adds', function () {
      const live = new StringFileData('hello world')
      const [op] = buildRestoreEditOperations(live, data(true), {
        legacyResolution,
      })
      expect((op as AddCommentOperation).resolved).to.deep.equal(
        legacyResolution
      )
    })

    it('keeps true without legacyResolution', function () {
      const live = new StringFileData('hello world')
      const [op] = buildRestoreEditOperations(live, data(true))
      expect((op as AddCommentOperation).resolved).to.equal(true)
    })

    it('passes a resolution with metadata through', function () {
      const live = new StringFileData('hello world')
      const [op] = buildRestoreEditOperations(live, data(by(BOB)), {
        legacyResolution,
      })
      expect((op as AddCommentOperation).resolved).to.deep.equal(by(BOB))
    })

    it('leaves a comment that is already resolved alone', function () {
      expect(
        buildRestoreEditOperations(data(by(BOB)), data(true), {
          legacyResolution,
        })
      ).to.deep.equal([])
    })

    async function storedFile(blobStore: InMemoryBlobStore) {
      const content = await blobStore.putString('hello world')
      const ranges = await blobStore.putObject({
        comments: [
          { id: COMMENT, ranges: [{ pos: 0, length: 5 }], resolved: true },
        ],
      })
      return File.createLazyFromBlobs(content, ranges)
    }

    async function writtenComments(
      blobStore: InMemoryBlobStore,
      operation: Operation
    ) {
      expect(operation).to.be.an.instanceof(AddFileOperation)
      const file = (operation as AddFileOperation).getFile()
      const ranges = (await blobStore.getObject(
        file.getRangesHash() as string
      )) as { comments: unknown[] }
      return ranges.comments
    }

    it('stamps old-format comments on a file it adds', async function () {
      const blobStore = new InMemoryBlobStore()
      const { operations } = await buildRestoreFileOperations({
        liveFile: null,
        targetFile: await storedFile(blobStore),
        pathname: 'main.tex',
        legacyResolution,
        blobStore,
      })
      expect(await writtenComments(blobStore, operations[0])).to.deep.equal([
        {
          id: COMMENT,
          ranges: [{ pos: 0, length: 5 }],
          resolved: { userId: ALICE, ts: LATER },
        },
      ])
    })

    it('stamps old-format comments on a restored copy', async function () {
      const blobStore = new InMemoryBlobStore()
      const { operations } = await buildAddRestoredFileOperations({
        file: await storedFile(blobStore),
        pathname: 'copy.tex',
        head: new Snapshot(),
        legacyResolution,
        blobStore,
      })
      expect(await writtenComments(blobStore, operations[0])).to.deep.equal([
        {
          id: COMMENT,
          ranges: [{ pos: 0, length: 5 }],
          resolved: { userId: ALICE, ts: LATER },
        },
      ])
    })
  })
})
