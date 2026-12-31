import { expect, describe, it } from 'vitest'
import { buildRestoreEditOperations } from '../../lib/restore_edit_operations.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import AddCommentOperation from '../../lib/operation/add_comment_operation.ts'
import DeleteCommentOperation from '../../lib/operation/delete_comment_operation.ts'
import TextOperation from '../../lib/operation/text_operation.ts'
import randomTextOperation from './support/random_text_operation.ts'
import * as random from './support/random.ts'
import type { TrackedChangeRawData, CommentRawData } from '../../lib/types.ts'

const USER = 'a'.repeat(24)
const OTHER = 'b'.repeat(24)
const TS = '2026-01-01T00:00:00.000Z'
const LATER = '2026-02-02T00:00:00.000Z'

function tracked(
  pos: number,
  length: number,
  type: 'insert' | 'delete',
  userId: string = USER,
  ts: string = TS
): TrackedChangeRawData {
  return { range: { pos, length }, tracking: { type, userId, ts } }
}

/**
 * The tracking that applies to each character of a file.
 *
 * Compared this way rather than range by range because the two are equal up to
 * how the ranges happen to be split: applying an operation merges adjacent
 * compatible ranges, so a target that carries two of them arrives back as one.
 */
function trackingPerCharacter(fileData: StringFileData): string {
  const map = new Array(fileData.content.length).fill('-')
  for (const change of fileData.trackedChanges.asSorted()) {
    for (let i = change.range.start; i < change.range.end; i++) {
      map[i] = `${change.tracking.type}/${change.tracking.userId}`
    }
  }
  return map.join(',')
}

function comments(fileData: StringFileData): CommentRawData[] {
  return fileData
    .getComments()
    .toArray()
    .map(comment => comment.toRaw())
    .sort((a, b) => a.id.localeCompare(b.id))
}

/**
 * Apply what the builder produced to a copy of the live file.
 */
function restore(
  live: StringFileData,
  target: StringFileData,
  opts: {
    commentIdMap?: Map<string, string>
    dropCommentIds?: Set<string>
    creators?: Map<string, string>
    legacyResolution?: { userId: string; ts: Date }
  } = {}
): { result: StringFileData; operations: any[] } {
  const operations = buildRestoreEditOperations(live, target, opts)
  const result = StringFileData.fromRaw(live.toRaw())
  for (const operation of operations) {
    result.edit(operation)
  }
  return { result, operations }
}

/**
 * Assert that the live file was made to hold exactly what the target holds.
 *
 * @return the operations, for a test that asserts about them too
 */
function expectRestored(
  live: StringFileData,
  target: StringFileData,
  opts: {
    commentIdMap?: Map<string, string>
    dropCommentIds?: Set<string>
    creators?: Map<string, string>
    legacyResolution?: { userId: string; ts: Date }
    /** where re-keying or dropping means the comments are not the target's as they stand */
    expectedComments?: CommentRawData[]
  } = {}
): any[] {
  const { result, operations } = restore(live, target, opts)
  expect(result.content).to.equal(target.content)
  expect(trackingPerCharacter(result)).to.equal(trackingPerCharacter(target))
  expect(comments(result)).to.deep.equal(
    opts.expectedComments ?? comments(target)
  )
  return operations
}

describe('buildRestoreEditOperations', function () {
  describe('content', function () {
    it('edits the content in place', function () {
      const operations = expectRestored(
        new StringFileData('hello world'),
        new StringFileData('goodbye world')
      )
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(TextOperation)
    })

    it('reports nothing to do where the files already agree', function () {
      const operations = buildRestoreEditOperations(
        new StringFileData('same'),
        new StringFileData('same')
      )
      expect(operations).to.deep.equal([])
    })

    it('creates the content where the live file is empty', function () {
      expectRestored(new StringFileData(''), new StringFileData('new text'))
    })

    it('empties the content where the target is empty', function () {
      expectRestored(
        new StringFileData('some text', [], [tracked(0, 4, 'insert')]),
        new StringFileData('')
      )
    })
  })

  describe('tracked changes', function () {
    it('adds a tracked insert the target has', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello brave world', [], [tracked(6, 6, 'insert')])
      )
    })

    it('adds a tracked delete the target has', function () {
      const operations = expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello cruel world', [], [tracked(6, 6, 'delete')])
      )
      const raw = operations[0].toJSON()
      expect(raw.textOperation).to.deep.include({
        i: 'cruel ',
        tracking: { type: 'delete', userId: USER, ts: TS },
      })
    })

    it('drops a tracked change the target does not have', function () {
      expectRestored(
        new StringFileData('hello brave world', [], [tracked(6, 6, 'insert')]),
        new StringFileData('hello brave world')
      )
    })

    it('reports nothing to do where both files carry the same tracked changes', function () {
      const operations = buildRestoreEditOperations(
        new StringFileData('hello brave world', [], [tracked(6, 6, 'insert')]),
        new StringFileData('hello brave world', [], [tracked(6, 6, 'insert')])
      )
      expect(operations).to.deep.equal([])
    })

    it('changes the type of a tracked change in place', function () {
      expectRestored(
        new StringFileData('abcdef', [], [tracked(2, 2, 'insert')]),
        new StringFileData('abcdef', [], [tracked(2, 2, 'delete')])
      )
    })

    it('restores tracked changes of more than one user', function () {
      expectRestored(
        new StringFileData('abcdef'),
        new StringFileData(
          'abcdef',
          [],
          [tracked(0, 3, 'insert', USER), tracked(3, 3, 'delete', OTHER, LATER)]
        )
      )
    })

    it('splits a tracked change the live file holds as one', function () {
      expectRestored(
        new StringFileData('abcdefgh', [], [tracked(0, 8, 'insert')]),
        new StringFileData(
          'abcdefgh',
          [],
          [tracked(2, 2, 'insert'), tracked(6, 2, 'delete', OTHER)]
        )
      )
    })

    it('swaps a tracked delete for a tracked insert elsewhere', function () {
      expectRestored(
        new StringFileData('one two three', [], [tracked(4, 4, 'delete')]),
        new StringFileData(
          'one two three',
          [],
          [tracked(8, 5, 'insert', OTHER, LATER)]
        )
      )
    })

    it('reads the target ranges in whatever order they arrive in', function () {
      // TrackedChangeList#asSorted is sorted only once the list has merged its
      // ranges, which a list read out of a ranges blob has not.
      expectRestored(
        new StringFileData('abcdefghij'),
        new StringFileData(
          'abcdefghij',
          [],
          [tracked(6, 4, 'delete', OTHER), tracked(0, 3, 'insert', USER)]
        )
      )
    })
  })

  describe('comments', function () {
    const RANGE = [{ pos: 0, length: 5 }]

    it('adds a comment the target has', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }])
      )
    })

    it('deletes a comment the target does not have', function () {
      const operations = expectRestored(
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        new StringFileData('hello world')
      )
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(DeleteCommentOperation)
    })

    it('restores the resolved state', function () {
      expectRestored(
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, resolved: true },
        ]),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }])
      )
    })

    it('writes a comment under the id it was re-keyed to', function () {
      const operations = expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        {
          commentIdMap: new Map([['c1', 'c2']]),
          expectedComments: [{ id: 'c2', ranges: RANGE }],
        }
      )
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(AddCommentOperation)
    })

    it('leaves out a comment it was told to drop', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        { dropCommentIds: new Set(['c1']), expectedComments: [] }
      )
    })

    it('restores a comment the target holds detached', function () {
      expectRestored(
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        new StringFileData('hello world', [{ id: 'c1', ranges: [] }])
      )
    })

    it('places a comment against the content the edit produces', function () {
      expectRestored(
        new StringFileData('xx hello world', [
          { id: 'c1', ranges: [{ pos: 3, length: 5 }] },
        ]),
        new StringFileData('hello world', [
          { id: 'c1', ranges: [{ pos: 0, length: 5 }] },
        ])
      )
    })

    it('leaves a comment the edit already moved into place alone', function () {
      const { operations } = restore(
        new StringFileData('xx hello world', [
          { id: 'c1', ranges: [{ pos: 3, length: 5 }] },
        ]),
        new StringFileData('hello world', [
          { id: 'c1', ranges: [{ pos: 0, length: 5 }] },
        ])
      )
      expect(operations).to.have.length(1)
      expect(operations[0]).to.be.an.instanceof(TextOperation)
    })

    it('restores who opened a comment', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, createdBy: USER },
        ])
      )
    })

    it('fills in who opened a comment that records no creator', function () {
      expectRestored(
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        {
          creators: new Map([['c1', USER]]),
          expectedComments: [{ id: 'c1', ranges: RANGE, createdBy: USER }],
        }
      )
    })

    it('keeps the creator a comment records over the one given', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, createdBy: USER },
        ]),
        { creators: new Map([['c1', OTHER]]) }
      )
    })

    it('keeps the live resolution of an agreeing comment it fills a creator in for', function () {
      const LIVE = { userId: OTHER, ts: LATER }
      expectRestored(
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, resolved: LIVE },
        ]),
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, resolved: { userId: USER, ts: TS } },
        ]),
        {
          creators: new Map([['c1', USER]]),
          expectedComments: [
            { id: 'c1', ranges: RANGE, resolved: LIVE, createdBy: USER },
          ],
        }
      )
    })

    it('does not restamp an agreeing comment it fills a creator in for', function () {
      const LIVE = { userId: OTHER, ts: LATER }
      expectRestored(
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, resolved: LIVE },
        ]),
        new StringFileData('hello world', [
          { id: 'c1', ranges: RANGE, resolved: true },
        ]),
        {
          creators: new Map([['c1', USER]]),
          legacyResolution: { userId: USER, ts: new Date(TS) },
          expectedComments: [
            { id: 'c1', ranges: RANGE, resolved: LIVE, createdBy: USER },
          ],
        }
      )
    })

    it('fills in the creator of a re-keyed comment by its target id', function () {
      expectRestored(
        new StringFileData('hello world'),
        new StringFileData('hello world', [{ id: 'c1', ranges: RANGE }]),
        {
          commentIdMap: new Map([['c1', 'c2']]),
          creators: new Map([['c1', USER]]),
          expectedComments: [{ id: 'c2', ranges: RANGE, createdBy: USER }],
        }
      )
    })
  })

  describe('round trip', function () {
    it(
      'reproduces a randomly edited file',
      random.test(250, () => {
        const { ids, comments: rawComments } = random.comments(2)
        const live = new StringFileData(random.string(30), rawComments)
        live.edit(randomTextOperation(live.content, ids))

        // Edit twice, so content, tracked changes and comment positions all
        // differ at once.
        const target = StringFileData.fromRaw(live.toRaw())
        target.edit(randomTextOperation(target.content, ids))
        target.edit(randomTextOperation(target.content, ids))

        expectRestored(live, target)
      })
    )
  })
})
