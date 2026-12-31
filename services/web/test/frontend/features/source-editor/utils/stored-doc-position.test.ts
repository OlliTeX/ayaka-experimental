import { expect } from 'chai'
import { Snapshot } from '@overleaf/editor-core'
import customLocalStorage from '../../../../../frontend/js/infrastructure/local-storage'
import {
  buildStorageKey,
  followRenamedDocPositions,
  migrateStoredDocPositions,
} from '../../../../../frontend/js/features/source-editor/utils/stored-doc-position'

const STORED_ID = '60f0d1e2c3b4a5968778695a'
const POSITION = { cursorPosition: { row: 3, column: 7 }, firstVisibleLine: 2 }

/** A project whose snapshot still knows a mongo id for `main.tex`. */
function snapshotNaming(
  pathname: string,
  { versionedAs = pathname }: { versionedAs?: string } = {}
) {
  return Snapshot.fromRaw({
    files: { [pathname]: { content: 'hello' } },
    v2DocVersions: { [STORED_ID]: { pathname: versionedAs, v: 1 } },
  })
}

describe('migrateStoredDocPositions', function () {
  beforeEach(function () {
    customLocalStorage.clear()
  })

  afterEach(function () {
    customLocalStorage.clear()
  })

  it('moves an entry to the pathname the doc is named by', function () {
    customLocalStorage.setItem(buildStorageKey(STORED_ID), POSITION)

    migrateStoredDocPositions(snapshotNaming('main.tex'))

    expect(
      customLocalStorage.getItem(buildStorageKey('main.tex'))
    ).to.deep.equal(POSITION)
    // Moved rather than copied: nothing looks the old id up again.
    expect(customLocalStorage.getItem(buildStorageKey(STORED_ID))).to.be.null
  })

  it('keeps an entry already under the pathname', function () {
    // The entry under the pathname is the newer one; the one under the old id
    // is stale.
    const current = { cursorPosition: { row: 9, column: 1 } }
    customLocalStorage.setItem(buildStorageKey(STORED_ID), POSITION)
    customLocalStorage.setItem(buildStorageKey('main.tex'), current)

    migrateStoredDocPositions(snapshotNaming('main.tex'))

    expect(
      customLocalStorage.getItem(buildStorageKey('main.tex'))
    ).to.deep.equal(current)
    expect(customLocalStorage.getItem(buildStorageKey(STORED_ID))).to.be.null
  })

  it('leaves an entry whose pathname the snapshot has lost', function () {
    // A stale `v2DocVersions` entry, naming a file the snapshot no longer holds: there
    // is nothing to move the position to.
    customLocalStorage.setItem(buildStorageKey(STORED_ID), POSITION)

    migrateStoredDocPositions(
      snapshotNaming('main.tex', { versionedAs: 'deleted.tex' })
    )

    expect(
      customLocalStorage.getItem(buildStorageKey(STORED_ID))
    ).to.deep.equal(POSITION)
    expect(customLocalStorage.getItem(buildStorageKey('deleted.tex'))).to.be
      .null
  })

  it('writes nothing for a doc that has no entry', function () {
    migrateStoredDocPositions(snapshotNaming('main.tex'))

    expect(customLocalStorage.getItem(buildStorageKey('main.tex'))).to.be.null
  })

  it('does nothing for a snapshot that names no doc by an id', function () {
    const snapshot = Snapshot.fromRaw({
      files: { 'main.tex': { content: '' } },
    })
    customLocalStorage.setItem(buildStorageKey('main.tex'), POSITION)

    migrateStoredDocPositions(snapshot)

    expect(
      customLocalStorage.getItem(buildStorageKey('main.tex'))
    ).to.deep.equal(POSITION)
  })
})

describe('followRenamedDocPositions', function () {
  beforeEach(function () {
    customLocalStorage.clear()
  })

  afterEach(function () {
    customLocalStorage.clear()
  })

  it('takes the entry of a doc that was renamed with it', function () {
    customLocalStorage.setItem(buildStorageKey('main.tex'), POSITION)

    followRenamedDocPositions([
      { pathname: 'main.tex', newPathname: 'renamed.tex' },
    ])

    expect(
      customLocalStorage.getItem(buildStorageKey('renamed.tex'))
    ).to.deep.equal(POSITION)
    expect(customLocalStorage.getItem(buildStorageKey('main.tex'))).to.be.null
  })

  it('takes the entry along a doc a change moved twice', function () {
    // A change can carry more than one move of the same file, since a move does not
    // compose with the next one. The moves arrive in the order they were made, and each
    // is applied to where the one before it left the doc.
    customLocalStorage.setItem(buildStorageKey('main.tex'), POSITION)

    followRenamedDocPositions([
      { pathname: 'main.tex', newPathname: 'middle.tex' },
      { pathname: 'middle.tex', newPathname: 'final.tex' },
    ])

    expect(
      customLocalStorage.getItem(buildStorageKey('final.tex'))
    ).to.deep.equal(POSITION)
    expect(customLocalStorage.getItem(buildStorageKey('middle.tex'))).to.be.null
    expect(customLocalStorage.getItem(buildStorageKey('main.tex'))).to.be.null
  })

  it('takes the entries of every doc a folder rename moved', function () {
    // A folder is the prefix its contents' pathnames share, so renaming one arrives as
    // a move per doc beneath it — none of which need be open.
    customLocalStorage.setItem(buildStorageKey('foo/a.tex'), POSITION)
    customLocalStorage.setItem(buildStorageKey('foo/bar/b.tex'), POSITION)

    followRenamedDocPositions([
      { pathname: 'foo/a.tex', newPathname: 'baz/a.tex' },
      { pathname: 'foo/bar/b.tex', newPathname: 'baz/bar/b.tex' },
    ])

    expect(
      customLocalStorage.getItem(buildStorageKey('baz/a.tex'))
    ).to.deep.equal(POSITION)
    expect(
      customLocalStorage.getItem(buildStorageKey('baz/bar/b.tex'))
    ).to.deep.equal(POSITION)
    expect(customLocalStorage.getItem(buildStorageKey('foo/a.tex'))).to.be.null
  })

  it('drops the entry of a doc that was deleted', function () {
    // Nothing to come back to, and a file created at that pathname later is not the
    // doc the position belongs to.
    customLocalStorage.setItem(buildStorageKey('main.tex'), POSITION)

    followRenamedDocPositions([{ pathname: 'main.tex', newPathname: '' }])

    expect(customLocalStorage.getItem(buildStorageKey('main.tex'))).to.be.null
  })

  it('writes nothing for a doc that has no entry', function () {
    followRenamedDocPositions([
      { pathname: 'main.tex', newPathname: 'renamed.tex' },
    ])

    expect(customLocalStorage.getItem(buildStorageKey('renamed.tex'))).to.be
      .null
  })
})
