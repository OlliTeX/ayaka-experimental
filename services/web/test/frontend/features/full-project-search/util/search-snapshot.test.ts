import { expect } from 'chai'
import { SearchQuery } from '@codemirror/search'
import { File, Snapshot } from '@overleaf/editor-core'
import {
  historySnapshotDocs,
  searchSnapshot,
} from '@modules/full-project-search/frontend/js/util/search-snapshot'

const HASH = 'a'.repeat(40)

describe('historySnapshotDocs', function () {
  let snapshot: Snapshot

  beforeEach(function () {
    snapshot = new Snapshot()
  })

  it('reads the docs the snapshot holds the content of', function () {
    snapshot.addFile('main.tex', File.fromString('hello'))
    snapshot.addFile('chapters/intro.tex', File.fromString('goodbye'))

    const docs = historySnapshotDocs(snapshot)

    expect(docs.getDocPaths()).to.have.members([
      'main.tex',
      'chapters/intro.tex',
    ])
    expect(docs.getDocContents('main.tex')).to.equal('hello')
    expect(docs.getDocContents('chapters/intro.tex')).to.equal('goodbye')
  })

  it('leaves out a file that is not a doc', function () {
    snapshot.addFile('main.tex', File.fromString('hello'))
    snapshot.addFile('frog.jpg', File.fromRaw({ hash: HASH, byteLength: 42 })!)

    expect(historySnapshotDocs(snapshot).getDocPaths()).to.deep.equal([
      'main.tex',
    ])
  })

  it('reads nothing of a doc whose content has not been loaded', function () {
    // As history holds a doc until something loads it: a hash, and a blob to fetch.
    snapshot.addFile('main.tex', File.fromRaw({ hash: HASH, stringLength: 5 })!)

    const docs = historySnapshotDocs(snapshot)

    // Still a doc of the project, so that a search says nothing about it either way
    // rather than reporting it as a doc with no matches.
    expect(docs.getDocPaths()).to.deep.equal(['main.tex'])
    expect(docs.getDocContents('main.tex')).to.be.null
  })

  it('reads nothing of a path the snapshot does not have', function () {
    expect(historySnapshotDocs(snapshot).getDocContents('main.tex')).to.be.null
  })

  it('reads a doc as the editor shows it, tracked deletes filtered out', function () {
    const file = File.fromRaw({
      content: 'hello, world',
      trackedChanges: [
        {
          range: { pos: 5, length: 7 },
          tracking: {
            type: 'delete',
            userId: 'user1',
            ts: '2026-01-01T00:00:00.000Z',
          },
        },
      ],
    })!
    snapshot.addFile('main.tex', file)

    expect(historySnapshotDocs(snapshot).getDocContents('main.tex')).to.equal(
      'hello'
    )
  })
})

describe('searchSnapshot', function () {
  it('returns the matching lines and hit positions from searchable docs', async function () {
    const snapshot = Snapshot.fromRaw({
      files: {
        'main.tex': { content: 'hello world\nhello again' },
        'frog.jpg': { hash: HASH, byteLength: 42 },
      },
    })

    const results = await searchSnapshot(
      historySnapshotDocs(snapshot),
      new SearchQuery({ search: 'hello', literal: true })
    )

    expect(results).to.deep.equal([
      {
        path: 'main.tex',
        lines: ['hello world', 'hello again'],
        hits: [
          { lineIndex: 0, matchIndex: 0, length: 5 },
          { lineIndex: 1, matchIndex: 0, length: 5 },
        ],
      },
    ])
  })

  it('returns no results for an empty query without reading the docs', async function () {
    const docs = {
      getDocPaths: () => {
        throw new Error('should not read docs')
      },
      getDocContents: () => {
        throw new Error('should not read docs')
      },
    }

    expect(
      await searchSnapshot(
        docs,
        new SearchQuery({ search: '   ', literal: true })
      )
    ).to.be.undefined
  })
})
