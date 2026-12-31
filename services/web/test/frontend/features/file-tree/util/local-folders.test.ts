import { expect } from 'chai'
import { Folder } from '../../../../../types/folder'
import {
  addedLocalFolder,
  keptLocalFolders,
  movedLocalFolders,
  withLocalFolders,
} from '@/features/file-tree/util/local-folders'

function createFolder(_id: string, name: string): Folder {
  return { _id, name, folders: [], docs: [], fileRefs: [] }
}

/** The folder names under a path in the tree, so a test can say where a folder landed. */
function folderNamesAt(rootFolder: Folder, path: string[]): string[] {
  const folder = path.reduce<Folder>(
    (folder, name) => folder.folders.find(child => child.name === name)!,
    rootFolder
  )
  return folder.folders.map(child => child.name).sort()
}

describe('local folders', function () {
  let rootFolder: Folder

  beforeEach(function () {
    // As `buildFileTree` produces it: a folder for every pathname prefix, and none
    // without a file under it.
    rootFolder = {
      _id: '',
      name: '',
      docs: [{ _id: 'main.tex', name: 'main.tex' }],
      fileRefs: [],
      folders: [
        {
          _id: 'foo',
          name: 'foo',
          docs: [{ _id: 'foo/a.tex', name: 'a.tex' }],
          fileRefs: [],
          folders: [],
        },
      ],
    }
  })

  describe('withLocalFolders', function () {
    it('adds a folder the snapshot has no pathname for', function () {
      withLocalFolders(rootFolder, ['chapters'], createFolder)

      expect(folderNamesAt(rootFolder, [])).to.deep.equal(['chapters', 'foo'])
      const chapters = rootFolder.folders.find(
        folder => folder.name === 'chapters'
      )!
      expect(chapters.docs).to.be.empty
      expect(chapters.fileRefs).to.be.empty
    })

    it('gives the folder its pathname as its id, as the tree does', function () {
      // The same id the folder will have once it holds a file, so the tree does not
      // lose which folder is selected and which is expanded when the first one arrives.
      withLocalFolders(rootFolder, ['foo/bar'], createFolder)

      const foo = rootFolder.folders.find(folder => folder.name === 'foo')!
      expect(foo.folders.map(folder => folder._id)).to.deep.equal(['foo/bar'])
    })

    it('creates the folders on the way to a nested one', function () {
      withLocalFolders(rootFolder, ['parts/one/deep'], createFolder)

      expect(folderNamesAt(rootFolder, [])).to.deep.equal(['foo', 'parts'])
      expect(folderNamesAt(rootFolder, ['parts'])).to.deep.equal(['one'])
      expect(folderNamesAt(rootFolder, ['parts', 'one'])).to.deep.equal([
        'deep',
      ])
    })

    it('leaves a folder the pathnames already gave the tree alone', function () {
      // The entry stays in the list once the folder has files in it, so this is the
      // state after a doc has been added to a folder made here.
      withLocalFolders(rootFolder, ['foo'], createFolder)

      expect(folderNamesAt(rootFolder, [])).to.deep.equal(['foo'])
      expect(rootFolder.folders[0].docs).to.have.length(1)
    })

    it('skips a folder whose name a file has taken', function () {
      // Not something the editor can produce — a new folder is refused a name its
      // parent already has — but another client can, and one name meaning two entities
      // in one folder is worse than the folder not showing.
      withLocalFolders(rootFolder, ['main.tex'], createFolder)

      expect(folderNamesAt(rootFolder, [])).to.deep.equal(['foo'])
    })
  })

  describe('addedLocalFolder', function () {
    it('adds the pathname', function () {
      expect(addedLocalFolder(['a'], 'b')).to.deep.equal(['a', 'b'])
    })

    it('answers the same list for a pathname it already has', function () {
      const pathnames = ['a']

      expect(addedLocalFolder(pathnames, 'a')).to.equal(pathnames)
    })
  })

  describe('keptLocalFolders', function () {
    it('adds the pathnames', function () {
      expect(keptLocalFolders(['a'], ['c', 'b'])).to.deep.equal(['a', 'b', 'c'])
    })

    it('answers the same list for pathnames it already has', function () {
      const pathnames = ['a', 'b']

      expect(keptLocalFolders(pathnames, ['b', 'a'])).to.equal(pathnames)
    })

    it('answers the same list for nothing to add', function () {
      const pathnames = ['a']

      expect(keptLocalFolders(pathnames, [])).to.equal(pathnames)
    })
  })

  describe('movedLocalFolders', function () {
    it('moves the folder', function () {
      expect(
        movedLocalFolders(['chapters'], { from: 'chapters', to: 'parts' })
      ).to.deep.equal(['parts'])
    })

    it('moves the folders below it with it', function () {
      expect(
        movedLocalFolders(['a', 'a/b', 'a/b/c'], { from: 'a', to: 'x/y' })
      ).to.deep.equal(['x/y', 'x/y/b', 'x/y/b/c'])
    })

    it('leaves a sibling whose name starts the same alone', function () {
      expect(
        movedLocalFolders(['foo', 'foo-bar'], { from: 'foo', to: 'baz' })
      ).to.deep.equal(['baz', 'foo-bar'])
    })

    it('removes the folder and everything below it for no target', function () {
      expect(
        movedLocalFolders(['a', 'a/b', 'other'], { from: 'a', to: null })
      ).to.deep.equal(['other'])
    })

    it('answers the same list when none of them is the folder', function () {
      // Which is every action on a folder history already holds. The same list rather
      // than an equal one, so that it costs no rebuild of the tree.
      const pathnames = ['a']

      expect(movedLocalFolders(pathnames, { from: 'b', to: 'c' })).to.equal(
        pathnames
      )
    })
  })
})
