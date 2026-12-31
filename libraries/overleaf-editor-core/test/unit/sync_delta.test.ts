import { expect, describe, it } from 'vitest'
import { diffFileTrees } from '../../lib/sync_delta.ts'
import type { SyncFileEntry } from '../../lib/sync_delta.ts'

function files(entries: Record<string, string>): Map<string, SyncFileEntry> {
  return new Map(
    Object.entries(entries).map(([pathname, hash]) => [pathname, { hash }])
  )
}

describe('diffFileTrees', function () {
  it('reports new and changed files as upserts and gone ones as removals', function () {
    expect(
      diffFileTrees(
        files({ 'same.tex': 'h1', 'changed.tex': 'h2', 'gone.tex': 'h3' }),
        files({ 'same.tex': 'h1', 'changed.tex': 'h4', 'new.tex': 'h5' })
      )
    ).to.deep.equal({
      upserts: [
        { pathname: 'changed.tex', hash: 'h4' },
        { pathname: 'new.tex', hash: 'h5' },
      ],
      removals: ['gone.tex'],
      moves: [],
    })
  })

  it('carries the size where the source knows it', function () {
    const to = new Map([['image.png', { hash: 'h1', byteLength: 10 }]])
    expect(diffFileTrees(new Map(), to).upserts).to.deep.equal([
      { pathname: 'image.png', hash: 'h1', byteLength: 10 },
    ])
  })

  it('recognises a rename by content', function () {
    expect(
      diffFileTrees(files({ 'old.tex': 'h1' }), files({ 'new.tex': 'h1' }))
    ).to.deep.equal({
      upserts: [],
      removals: [],
      moves: [{ from: 'old.tex', to: 'new.tex', hash: 'h1' }],
    })
  })

  it('pairs an unrelated removed file and added file with the same content', function () {
    expect(
      diffFileTrees(
        files({ 'notes.tex': 'empty', 'main.tex': 'h1' }),
        files({ 'main.tex': 'h1', 'appendix.tex': 'empty' })
      )
    ).to.deep.equal({
      upserts: [],
      removals: [],
      moves: [{ from: 'notes.tex', to: 'appendix.tex', hash: 'empty' }],
    })
  })

  it('does not take a rename onto a pathname that was there as a move', function () {
    expect(
      diffFileTrees(
        files({ 'a.tex': 'h1', 'b.tex': 'h2' }),
        files({ 'b.tex': 'h1' })
      )
    ).to.deep.equal({
      upserts: [{ pathname: 'b.tex', hash: 'h1' }],
      removals: ['a.tex'],
      moves: [],
    })
  })

  it('leaves a rename it cannot tell apart as a removal and an add', function () {
    expect(
      diffFileTrees(
        files({ 'a.tex': 'empty', 'b.tex': 'empty' }),
        files({ 'c.tex': 'empty', 'd.tex': 'empty' })
      )
    ).to.deep.equal({
      upserts: [
        { pathname: 'c.tex', hash: 'empty' },
        { pathname: 'd.tex', hash: 'empty' },
      ],
      removals: ['a.tex', 'b.tex'],
      moves: [],
    })
  })

  it('leaves a rename with an edit as a removal and an add', function () {
    expect(
      diffFileTrees(files({ 'old.tex': 'h1' }), files({ 'new.tex': 'h2' }))
    ).to.deep.equal({
      upserts: [{ pathname: 'new.tex', hash: 'h2' }],
      removals: ['old.tex'],
      moves: [],
    })
  })

  it('reports nothing for the same files', function () {
    expect(
      diffFileTrees(files({ 'a.tex': 'h1' }), files({ 'a.tex': 'h1' }))
    ).to.deep.equal({ upserts: [], removals: [], moves: [] })
  })
})
