import { expect, describe, beforeEach, it } from 'vitest'
import { buildReplaceRangeOperations } from '../../lib/build_replace_range_operations.ts'
import File from '../../lib/file.ts'
import Snapshot from '../../lib/snapshot.ts'
import StringFileData from '../../lib/file_data/string_file_data.ts'
import EditFileOperation from '../../lib/operation/edit_file_operation.ts'
import InMemoryBlobStore from './support/in_memory_blob_store.ts'

const TS = new Date('2026-07-10T00:00:00.000Z')
const TRACKING = { userId: 'user-1', ts: TS }
const PATHNAME = 'references.bib'

type Edit = { start: number; end: number; text: string }

const BIB =
  '@misc{a,\n  title={A}\n}\n\n@misc{b,\n  title={B}\n}\n\n@misc{c,\n  title={C}\n}\n'

// The range of the entry with the given key, found in the content
function entryRange(content: string, key: string) {
  const start = content.indexOf(`@misc{${key},`)
  const end = content.indexOf('\n}', start) + '\n}'.length
  return { start, end }
}

describe('buildReplaceRangeOperations', function () {
  let blobStore: InMemoryBlobStore
  beforeEach(function () {
    blobStore = new InMemoryBlobStore()
  })

  it('replaces a range with text', function () {
    const file = File.fromString('hello brave world')
    applyReplace(file, { edits: [{ start: 6, end: 11, text: 'new' }] })
    expect(file.getContent()).to.equal('hello new world')
  })

  it('inserts when the range is empty', function () {
    const file = File.fromString('hello world')
    applyReplace(file, { edits: [{ start: 5, end: 5, text: ',' }] })
    expect(file.getContent()).to.equal('hello, world')
  })

  it('deletes when the text is empty', function () {
    const file = File.fromString('hello brave world')
    applyReplace(file, { edits: [{ start: 5, end: 11, text: '' }] })
    expect(file.getContent()).to.equal('hello world')
  })

  it('replaces the whole content', function () {
    const file = File.fromString('abc')
    applyReplace(file, { edits: [{ start: 0, end: 3, text: 'xyz' }] })
    expect(file.getContent()).to.equal('xyz')
  })

  it('reports an empty range with empty text as a noop', function () {
    const file = File.fromString('hello')
    const { operations, status } = buildReplaceRangeOperations({
      file,
      pathname: PATHNAME,
      edits: [{ start: 2, end: 2, text: '' }],
    })
    expect(status).to.equal('noop')
    expect(operations).to.deep.equal([])
  })

  it('reports no edits as a noop', function () {
    const file = File.fromString('hello')
    const { operations, status } = buildReplaceRangeOperations({
      file,
      pathname: PATHNAME,
      edits: [],
    })
    expect(status).to.equal('noop')
    expect(operations).to.deep.equal([])
  })

  it('reports several empty ranges with empty text as a noop', function () {
    const file = File.fromString('hello')
    const { operations, status } = buildReplaceRangeOperations({
      file,
      pathname: PATHNAME,
      edits: [
        { start: 2, end: 2, text: '' },
        { start: 4, end: 4, text: '' },
      ],
    })
    expect(status).to.equal('noop')
    expect(operations).to.deep.equal([])
  })

  it('records the replacement as a tracked delete and a tracked insert', function () {
    const file = File.fromString('hello brave world')
    applyReplace(file, {
      edits: [{ start: 6, end: 11, text: 'new' }],
      tracking: TRACKING,
    })
    expect(file.getContent()).to.equal('hello newbrave world')
    expect(file.getContent({ filterTrackedDeletes: true })).to.equal(
      'hello new world'
    )
    expect(file.getTrackedChanges().toRaw()).to.deep.equal([
      {
        range: { pos: 6, length: 3 },
        tracking: { type: 'insert', userId: 'user-1', ts: TS.toISOString() },
      },
      {
        range: { pos: 9, length: 5 },
        tracking: { type: 'delete', userId: 'user-1', ts: TS.toISOString() },
      },
    ])
  })

  it('tracks only the characters that changed, the insert before the delete', function () {
    const file = File.fromString('year = {2017}')
    applyReplace(file, {
      edits: [{ start: 0, end: 13, text: 'year = {2018}' }],
      tracking: TRACKING,
    })
    expect(file.getContent()).to.equal('year = {20187}')
    expect(file.getContent({ filterTrackedDeletes: true })).to.equal(
      'year = {2018}'
    )
    expect(file.getTrackedChanges().toRaw()).to.deep.equal([
      {
        range: { pos: 11, length: 1 },
        tracking: { type: 'insert', userId: 'user-1', ts: TS.toISOString() },
      },
      {
        range: { pos: 12, length: 1 },
        tracking: { type: 'delete', userId: 'user-1', ts: TS.toISOString() },
      },
    ])
  })

  describe('removing text inside a tracked insert', function () {
    const insertTracking = {
      type: 'insert' as const,
      userId: 'user-2',
      ts: TS.toISOString(),
    }
    const raw = {
      content: 'keep INSERTED end',
      trackedChanges: [
        {
          range: { pos: 'keep '.length, length: 'INSERTED'.length },
          tracking: insertTracking,
        },
      ],
    }

    it('removes a whole tracked insert physically', function () {
      const file = new File(StringFileData.fromRaw(raw))
      applyReplace(file, {
        edits: [{ start: 5, end: 13, text: '' }],
        tracking: TRACKING,
      })
      expect(file.getContent()).to.equal('keep  end')
      expect(file.getTrackedChanges().toRaw()).to.deep.equal([])
    })

    it('removes physically only the part inside the tracked insert', function () {
      const file = new File(StringFileData.fromRaw(raw))
      applyReplace(file, {
        edits: [{ start: 3, end: 9, text: '' }],
        tracking: TRACKING,
      })
      expect(file.getContent()).to.equal('keep RTED end')
      expect(file.getTrackedChanges().toRaw()).to.deep.equal([
        {
          range: { pos: 3, length: 2 },
          tracking: { type: 'delete', userId: 'user-1', ts: TS.toISOString() },
        },
        { range: { pos: 5, length: 4 }, tracking: insertTracking },
      ])
    })
  })

  describe('with tracked deletes', function () {
    const deleted = {
      type: 'delete' as const,
      userId: 'user-2',
      ts: TS.toISOString(),
    }

    it('uses offsets into the content without the tracked deletes', function () {
      const raw = {
        content: 'keep gone @a{x,} end',
        trackedChanges: [
          {
            range: { pos: 'keep '.length, length: 'gone '.length },
            tracking: deleted,
          },
        ],
      }
      const file = new File(StringFileData.fromRaw(raw))
      const visible = file.getContent({ filterTrackedDeletes: true }) ?? ''
      const start = visible.indexOf('@a{x,}')
      applyReplace(file, {
        edits: [{ start, end: start + '@a{x,}'.length, text: '@a{y,}' }],
      })
      expect(file.getContent()).to.equal('keep gone @a{y,} end')
      expect(file.getContent({ filterTrackedDeletes: true })).to.equal(
        'keep @a{y,} end'
      )
    })

    it('edits the visible entry when a deleted one has the same key', function () {
      const gone = '@misc{a,\n  title={Old}\n}\n\n'
      const live = '@misc{a,\n  title={New}\n}\n'
      const file = new File(
        StringFileData.fromRaw({
          content: gone + live,
          trackedChanges: [
            { range: { pos: 0, length: gone.length }, tracking: deleted },
          ],
        })
      )
      const visible = file.getContent({ filterTrackedDeletes: true }) ?? ''
      applyReplace(file, {
        edits: [
          { start: 0, end: visible.length, text: '@misc{a,\n  title={X}\n}\n' },
        ],
      })
      expect(file.getContent()).to.equal(gone + '@misc{a,\n  title={X}\n}\n')
      expect(file.getTrackedChanges().toRaw()).to.deep.equal([
        { range: { pos: 0, length: gone.length }, tracking: deleted },
      ])
    })

    it('keeps a tracked delete inside the range it removes', function () {
      const file = new File(
        StringFileData.fromRaw({
          content: 'one two three',
          trackedChanges: [{ range: { pos: 4, length: 4 }, tracking: deleted }],
        })
      )
      // visible is 'one three'
      applyReplace(file, { edits: [{ start: 2, end: 6, text: '' }] })
      expect(file.getContent({ filterTrackedDeletes: true })).to.equal('onree')
      expect(file.getContent()).to.equal('ontwo ree')
    })
  })

  describe('with several edits', function () {
    it('deletes several ranges', function () {
      const file = File.fromString(BIB)
      applyReplace(file, {
        edits: [
          { ...entryRange(BIB, 'a'), text: '' },
          { ...entryRange(BIB, 'c'), text: '' },
        ],
      })
      expect(file.getContent()).to.equal('\n\n@misc{b,\n  title={B}\n}\n\n\n')
    })

    it('measures every offset against the original content', function () {
      const file = File.fromString('one two three four')
      applyReplace(file, {
        edits: [
          { start: 0, end: 3, text: 'a much longer replacement' },
          { start: 4, end: 7, text: '' },
          { start: 14, end: 18, text: 'X' },
        ],
      })
      expect(file.getContent()).to.equal('a much longer replacement  three X')
    })

    it('replaces one range and deletes another', function () {
      const file = File.fromString(BIB)
      applyReplace(file, {
        edits: [
          { ...entryRange(BIB, 'a'), text: '@misc{x,\n  title={X}\n}' },
          { ...entryRange(BIB, 'c'), text: '' },
        ],
      })
      expect(file.getContent()).to.equal(
        '@misc{x,\n  title={X}\n}\n\n@misc{b,\n  title={B}\n}\n\n\n'
      )
    })

    it('inserts at several places', function () {
      const file = File.fromString('abc')
      applyReplace(file, {
        edits: [
          { start: 1, end: 1, text: '-' },
          { start: 2, end: 2, text: '+' },
        ],
      })
      expect(file.getContent()).to.equal('a-b+c')
    })

    it('accepts edits that touch each other', function () {
      const file = File.fromString('abcdef')
      applyReplace(file, {
        edits: [
          { start: 0, end: 2, text: '' },
          { start: 2, end: 4, text: 'X' },
        ],
      })
      expect(file.getContent()).to.equal('Xef')
    })

    it('records every range as a tracked change', function () {
      const file = File.fromString(BIB)
      const a = entryRange(BIB, 'a')
      const c = entryRange(BIB, 'c')
      applyReplace(file, {
        edits: [
          { ...a, text: '' },
          { ...c, text: '' },
        ],
        tracking: TRACKING,
      })
      expect(file.getContent()).to.equal(BIB)
      expect(file.getContent({ filterTrackedDeletes: true })).to.equal(
        '\n\n@misc{b,\n  title={B}\n}\n\n\n'
      )
      expect(file.getTrackedChanges().toRaw()).to.deep.equal([
        {
          range: { pos: a.start, length: a.end - a.start },
          tracking: { type: 'delete', userId: 'user-1', ts: TS.toISOString() },
        },
        {
          range: { pos: c.start, length: c.end - c.start },
          tracking: { type: 'delete', userId: 'user-1', ts: TS.toISOString() },
        },
      ])
    })
  })

  describe('refusing bad ranges', function () {
    it('refuses a range outside the file', function () {
      const file = File.fromString('abc')
      for (const [start, end] of [
        [-1, 1],
        [2, 1],
        [0, 4],
      ]) {
        expect(() => build(file, [{ start, end, text: 'x' }])).to.throw(
          RangeError
        )
      }
    })

    it('refuses edits that are not ordered', function () {
      const file = File.fromString('abcdef')
      expect(() =>
        build(file, [
          { start: 4, end: 5, text: '' },
          { start: 0, end: 1, text: '' },
        ])
      ).to.throw(RangeError)
    })

    it('refuses edits that overlap', function () {
      const file = File.fromString('abcdef')
      expect(() =>
        build(file, [
          { start: 0, end: 4, text: '' },
          { start: 3, end: 5, text: '' },
        ])
      ).to.throw(RangeError)
    })

    it('refuses a later edit outside the file', function () {
      const file = File.fromString('abc')
      expect(() =>
        build(file, [
          { start: 0, end: 1, text: '' },
          { start: 2, end: 4, text: '' },
        ])
      ).to.throw(RangeError)
    })
  })

  it('refuses to edit a file that is not editable', async function () {
    const blob = await blobStore.putBinary('\x00\x01binary')
    const file = File.createLazyFromBlobs(blob)
    expect(() => build(file, [{ start: 0, end: 1, text: 'x' }])).to.throw(
      File.NotEditableError
    )
  })
})

function build(file: File, edits: Edit[]) {
  return buildReplaceRangeOperations({ file, pathname: PATHNAME, edits })
}

function applyReplace(
  file: File,
  args: {
    edits: Edit[]
    tracking?: { userId: string; ts: Date }
  }
) {
  const { operations, status } = buildReplaceRangeOperations({
    file,
    pathname: PATHNAME,
    ...args,
  })
  expect(status).to.equal('applied')
  expect(operations).to.have.length(1)
  const operation = operations[0]
  if (!(operation instanceof EditFileOperation)) {
    expect.fail('expected an EditFileOperation')
    return
  }
  expect(operation.getPathname()).to.equal(PATHNAME)
  const snapshot = new Snapshot()
  snapshot.addFile(PATHNAME, file)
  operation.applyTo(snapshot)
}
