import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import mongodb from 'mongodb-legacy'
import Settings from '@overleaf/settings'

const { ObjectId } = mongodb

const MODULE_PATH =
  '../../../../app/src/Features/Uploads/FileSystemImportManager.mjs'

function createTree(base, tree) {
  fs.mkdirSync(base, { recursive: true })
  for (const [name, content] of Object.entries(tree)) {
    const fullPath = path.join(base, name)
    if (Buffer.isBuffer(content) || typeof content === 'string') {
      fs.writeFileSync(fullPath, content)
    } else if (content && typeof content.symlink === 'string') {
      fs.symlinkSync(content.symlink, fullPath)
    } else {
      createTree(fullPath, content)
    }
  }
}

describe('FileSystemImportManager', function () {
  beforeEach(async function (ctx) {
    ctx.projectId = new ObjectId()
    ctx.folderId = new ObjectId()
    ctx.newFolderId = new ObjectId()
    ctx.userId = new ObjectId()

    ctx.EditorController = {
      promises: {
        addDoc: sinon.stub().resolves(),
        addFile: sinon.stub().resolves(),
        upsertDoc: sinon.stub().resolves(),
        upsertFile: sinon.stub().resolves(),
        addFolder: sinon.stub().resolves({ _id: ctx.newFolderId }),
      },
    }

    vi.doMock('@overleaf/settings', () => ({
      default: {
        textExtensions: ['tex', 'txt'],
        editableFilenames: [
          'latexmkrc',
          '.latexmkrc',
          'makefile',
          'gnumakefile',
        ],
        fileIgnorePattern: Settings.fileIgnorePattern, // use the real pattern from the default settings
      },
    }))

    vi.doMock('../../../../app/src/Features/Editor/EditorController', () => ({
      default: ctx.EditorController,
    }))

    ctx.blob = { hash: 'a'.repeat(40) }
    ctx.blobStore = { putFile: sinon.stub().resolves(ctx.blob) }
    vi.doMock(
      '../../../../app/src/Features/History/HistoryBlobStore.mjs',
      () => ({
        default: class {
          constructor(historyId) {
            ctx.blobStoreHistoryId = historyId
          }

          putFile(fsPath) {
            return ctx.blobStore.putFile(fsPath)
          }
        },
      })
    )

    ctx.setContent = sinon
      .stub()
      .callsFake(async (projectId, historyId, pathname) => ({
        status: 'applied',
        version: 4,
        pathname,
      }))
    vi.doMock(
      '../../../../app/src/Features/History/HistoryOTContentManager.mjs',
      () => ({ setContent: ctx.setContent })
    )

    ctx.FileSystemImportManager = (await import(MODULE_PATH)).default
  })

  describe('importDir', function () {
    beforeEach(async function (ctx) {
      ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'import-test-'))
      ctx.importPath = path.join(ctx.tmpDir, 'import-test')
      createTree(ctx.tmpDir, {
        'import-test': {
          'main.tex': 'My thesis',
          'link-to-main.tex': {
            symlink: path.join(ctx.tmpDir, 'import-test', 'main.tex'),
          },
          '.DS_Store': 'Should be ignored',
          images: { 'cat.jpg': Buffer.from([1, 2, 3, 4]) },
          'line-endings': {
            'unix.txt': 'one\ntwo\nthree',
            'mac.txt': 'uno\rdos\rtres',
            'windows.txt': 'ein\r\nzwei\r\ndrei',
            'mixed.txt': 'uno\rdue\r\ntre\nquattro',
          },
          encodings: {
            'utf16le.txt': Buffer.from('\ufeffétonnant!', 'utf16le'),
            'latin1.txt': Buffer.from('tétanisant!', 'latin1'),
          },
        },
        symlink: { symlink: path.join(ctx.tmpDir, 'import-test') },
      })
      ctx.entries = await ctx.FileSystemImportManager.promises.importDir(
        ctx.importPath
      )
      ctx.projectPaths = ctx.entries.map(x => x.projectPath)
    })

    afterEach(function (ctx) {
      fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
    })

    it('should import regular docs', function (ctx) {
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/main.tex',
        lines: ['My thesis'],
      })
    })

    it('should skip symlinks inside the import folder', function (ctx) {
      expect(ctx.projectPaths).not.to.include('/link-to-main.tex')
    })

    it('should skip ignored files', function (ctx) {
      expect(ctx.projectPaths).not.to.include('/.DS_Store')
    })

    it('should import binary files', function (ctx) {
      expect(ctx.entries).to.deep.include({
        type: 'file',
        projectPath: '/images/cat.jpg',
        fsPath: path.join(ctx.importPath, 'images', 'cat.jpg'),
      })
    })

    it('should deal with Mac/Windows/Unix line endings', function (ctx) {
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/line-endings/unix.txt',
        lines: ['one', 'two', 'three'],
      })
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/line-endings/mac.txt',
        lines: ['uno', 'dos', 'tres'],
      })
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/line-endings/windows.txt',
        lines: ['ein', 'zwei', 'drei'],
      })
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/line-endings/mixed.txt',
        lines: ['uno', 'due', 'tre', 'quattro'],
      })
    })

    it('should import documents with latin1 encoding', function (ctx) {
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/encodings/latin1.txt',
        lines: ['tétanisant!'],
      })
    })

    it('should import documents with utf16-le encoding', function (ctx) {
      expect(ctx.entries).to.deep.include({
        type: 'doc',
        projectPath: '/encodings/utf16le.txt',
        lines: ['\ufeffétonnant!'],
      })
    })

    it('should error when the root folder is a symlink', async function (ctx) {
      await expect(
        ctx.FileSystemImportManager.promises.importDir(
          path.join(ctx.tmpDir, 'symlink')
        )
      ).to.be.rejected
    })
  })

  describe('addEntity', function () {
    describe('with directory', function () {
      beforeEach(async function (ctx) {
        ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addentity-dir-'))
        ctx.fsPath = path.join(ctx.tmpDir, 'path', 'to', 'folder')
        createTree(ctx.tmpDir, {
          path: {
            to: {
              folder: {
                'doc.tex': 'one\ntwo\nthree',
                'image.jpg': Buffer.from([1, 2, 3, 4]),
              },
            },
          },
        })
        await ctx.FileSystemImportManager.promises.addEntity(
          ctx.userId,
          ctx.projectId,
          ctx.folderId,
          'folder',
          ctx.fsPath,
          false
        )
      })

      afterEach(function (ctx) {
        fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
      })

      it('should add a folder to the project', function (ctx) {
        ctx.EditorController.promises.addFolder.should.have.been.calledWith(
          ctx.projectId,
          ctx.folderId,
          'folder',
          'upload'
        )
      })

      it("should add the folder's contents", function (ctx) {
        ctx.EditorController.promises.addDoc.should.have.been.calledWith(
          ctx.projectId,
          ctx.newFolderId,
          'doc.tex',
          ['one', 'two', 'three'],
          'upload',
          ctx.userId
        )
        ctx.EditorController.promises.addFile.should.have.been.calledWith(
          ctx.projectId,
          ctx.newFolderId,
          'image.jpg',
          path.join(ctx.fsPath, 'image.jpg'),
          null,
          'upload',
          ctx.userId
        )
      })
    })

    describe('with binary file', function () {
      beforeEach(function (ctx) {
        ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addentity-bin-'))
        ctx.fsPath = path.join(ctx.tmpDir, 'uploaded-file')
        createTree(ctx.tmpDir, {
          'uploaded-file': Buffer.from([1, 2, 3, 4]),
        })
      })

      afterEach(function (ctx) {
        fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
      })

      describe('with replace set to false', function () {
        beforeEach(async function (ctx) {
          await ctx.FileSystemImportManager.promises.addEntity(
            ctx.userId,
            ctx.projectId,
            ctx.folderId,
            'image.jpg',
            ctx.fsPath,
            false
          )
        })

        it('should add the file', function (ctx) {
          ctx.EditorController.promises.addFile.should.have.been.calledWith(
            ctx.projectId,
            ctx.folderId,
            'image.jpg',
            ctx.fsPath,
            null,
            'upload',
            ctx.userId
          )
        })
      })

      describe('with replace set to true', function () {
        beforeEach(async function (ctx) {
          await ctx.FileSystemImportManager.promises.addEntity(
            ctx.userId,
            ctx.projectId,
            ctx.folderId,
            'image.jpg',
            ctx.fsPath,
            true
          )
        })

        it('should add the file', function (ctx) {
          ctx.EditorController.promises.upsertFile.should.have.been.calledWith(
            ctx.projectId,
            ctx.folderId,
            'image.jpg',
            ctx.fsPath,
            null,
            'upload',
            ctx.userId
          )
        })
      })
    })

    for (const [lineEndingDescription, lineEnding] of [
      ['Unix', '\n'],
      ['Mac', '\r'],
      ['Windows', '\r\n'],
    ]) {
      describe(`with text file (${lineEndingDescription} line endings)`, function () {
        beforeEach(function (ctx) {
          ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addentity-txt-'))
          ctx.fsPath = path.join(ctx.tmpDir, 'path', 'to', 'uploaded-file')
          createTree(ctx.tmpDir, {
            path: {
              to: {
                'uploaded-file': `one${lineEnding}two${lineEnding}three`,
              },
            },
          })
        })

        afterEach(function (ctx) {
          fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
        })

        describe('with replace set to false', function () {
          beforeEach(async function (ctx) {
            await ctx.FileSystemImportManager.promises.addEntity(
              ctx.userId,
              ctx.projectId,
              ctx.folderId,
              'doc.tex',
              ctx.fsPath,
              false
            )
          })

          it('should insert the doc', function (ctx) {
            ctx.EditorController.promises.addDoc.should.have.been.calledWith(
              ctx.projectId,
              ctx.folderId,
              'doc.tex',
              ['one', 'two', 'three'],
              'upload',
              ctx.userId
            )
          })
        })

        describe('with replace set to true', function () {
          beforeEach(async function (ctx) {
            await ctx.FileSystemImportManager.promises.addEntity(
              ctx.userId,
              ctx.projectId,
              ctx.folderId,
              'doc.tex',
              ctx.fsPath,
              true
            )
          })

          it('should upsert the doc', function (ctx) {
            ctx.EditorController.promises.upsertDoc.should.have.been.calledWith(
              ctx.projectId,
              ctx.folderId,
              'doc.tex',
              ['one', 'two', 'three'],
              'upload',
              ctx.userId
            )
          })
        })
      })
    }

    describe('with symlink', function () {
      beforeEach(function (ctx) {
        ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addentity-sym-'))
        ctx.fsPath = path.join(ctx.tmpDir, 'path', 'to', 'symlink')
        createTree(ctx.tmpDir, {
          path: {
            to: {
              symlink: { symlink: '/etc/passwd' },
            },
          },
        })
      })

      afterEach(function (ctx) {
        fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
      })

      it('should stop with an error', async function (ctx) {
        await expect(
          ctx.FileSystemImportManager.promises.addEntity(
            ctx.userId,
            ctx.projectId,
            ctx.folderId,
            'main.tex',
            ctx.fsPath,
            false
          )
        ).to.be.rejectedWith('path is symlink')
        ctx.EditorController.promises.addFolder.should.not.have.been.called
        ctx.EditorController.promises.addDoc.should.not.have.been.called
        ctx.EditorController.promises.addFile.should.not.have.been.called
      })
    })
  })

  describe('addFileToHistory', function () {
    beforeEach(function (ctx) {
      ctx.historyId = '1234567890'
      ctx.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'addtohistory-'))
      ctx.write = content => {
        ctx.fsPath = path.join(ctx.tmpDir, 'uploaded-file')
        fs.writeFileSync(ctx.fsPath, content)
      }
      ctx.addFileToHistory = (pathname, opts = {}) =>
        ctx.FileSystemImportManager.promises.addFileToHistory(ctx.fsPath, {
          userId: ctx.userId,
          projectId: ctx.projectId,
          historyId: ctx.historyId,
          pathname,
          baseVersion: 3,
          trackChanges: false,
          ...opts,
        })
    })

    afterEach(function (ctx) {
      fs.rmSync(ctx.tmpDir, { recursive: true, force: true })
    })

    it('writes an editable file as content', async function (ctx) {
      ctx.write('one\r\ntwo\rthree')

      expect(await ctx.addFileToHistory('chapters/doc.tex')).to.deep.equal({
        pathname: 'chapters/doc.tex',
      })
      expect(ctx.setContent).to.have.been.calledOnce
      const [projectId, historyId, pathname, opts] =
        ctx.setContent.firstCall.args
      expect(projectId).to.equal(ctx.projectId)
      expect(historyId).to.equal(ctx.historyId)
      expect(pathname).to.equal('chapters/doc.tex')
      // Newlines normalised, as they are for an upload into a file tree in mongo.
      expect(opts.content).to.equal('one\ntwo\nthree')
      expect(opts.blob).to.be.undefined
      expect(opts.tracking).to.be.undefined
      expect(opts.baseVersion).to.equal(3)
      expect(opts.userId).to.equal(ctx.userId)
      expect(opts.source).to.equal('upload')
      expect(ctx.blobStore.putFile).to.not.have.been.called
    })

    it('records the change as tracked changes where they are on', async function (ctx) {
      ctx.write('one')

      await ctx.addFileToHistory('doc.tex', { trackChanges: true })

      const { tracking } = ctx.setContent.firstCall.args[3]
      expect(tracking.userId).to.equal(ctx.userId)
      expect(tracking.ts).to.be.an.instanceOf(Date)
    })

    it('writes a binary file as a blob', async function (ctx) {
      ctx.write(Buffer.from([1, 2, 3, 4]))

      await ctx.addFileToHistory('figures/image.jpg')

      expect(ctx.blobStore.putFile).to.have.been.calledWith(ctx.fsPath)
      expect(ctx.blobStoreHistoryId).to.equal(ctx.historyId)
      const opts = ctx.setContent.firstCall.args[3]
      expect(opts.blob).to.equal(ctx.blob)
      expect(opts.content).to.be.undefined
      expect(opts.tracking).to.be.undefined
    })

    it('writes content history cannot edit as a blob', async function (ctx) {
      // Outside the basic multilingual plane, so no text operation can carry it.
      ctx.write('one \u{1f600} two')

      await ctx.addFileToHistory('doc.tex')

      expect(ctx.blobStore.putFile).to.have.been.calledWith(ctx.fsPath)
      expect(ctx.setContent.firstCall.args[3].content).to.be.undefined
    })

    it('reports the pathname the content was written to', async function (ctx) {
      ctx.write('one')
      // The file was renamed since the version the pathname was taken from.
      ctx.setContent.resolves({
        status: 'applied',
        version: 5,
        pathname: 'renamed.tex',
      })

      expect(await ctx.addFileToHistory('doc.tex')).to.deep.equal({
        pathname: 'renamed.tex',
      })
    })

    it('refuses a pathname that is not clean', async function (ctx) {
      ctx.write('one')

      await expect(ctx.addFileToHistory('../outside.tex')).to.be.rejectedWith(
        'Invalid path'
      )
      expect(ctx.setContent).to.not.have.been.called
    })
  })
})
