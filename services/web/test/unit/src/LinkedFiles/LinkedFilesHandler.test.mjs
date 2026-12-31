import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import Path from 'node:path'
import { Readable } from 'node:stream'
import { File } from '@overleaf/editor-core'

const modulePath =
  '../../../../app/src/Features/LinkedFiles/LinkedFilesHandler.mjs'

const HISTORY_ID = '123456789'
const SOURCE_HISTORY_ID = '987654321'
const PATHNAME = 'refs/linked.bib'
const BASE_VERSION = 7
const CONTENT = 'linked file content'
// Invalid UTF-8, so this content is not editable text.
const BINARY_CONTENT = Buffer.from([0xff, 0xfe, 0xfd])

// The module under test is imported dynamically in each test, so it resolves
// its own copy of the error classes. Assert on the stable `name` property
// rather than `instanceof`, which would compare against a different class
// instance.
async function getRejection(promise) {
  try {
    await promise
    return null
  } catch (error) {
    return error
  }
}

// The git-style sha1 history-v1 addresses blobs by.
function gitBlobHash(content) {
  const buffer = Buffer.from(content)
  return crypto
    .createHash('sha1')
    .update(`blob ${buffer.byteLength}\0`)
    .update(buffer)
    .digest('hex')
}

describe('LinkedFilesHandler', function () {
  beforeEach(async function (ctx) {
    ctx.projectId = '507f1f77bcf86cd799439011'
    ctx.userId = '507f1f77bcf86cd799439012'
    ctx.project = { _id: ctx.projectId, name: 'source project' }
    ctx.linkedFileData = { provider: 'url', url: 'http://example.com/foo' }

    ctx.Project = {
      findOne: sinon.stub().returns({ exec: sinon.stub().resolves(null) }),
    }
    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves(ctx.project),
      },
    }

    // A real file, as the history path stats and hashes it.
    ctx.tempFiles = []
    ctx.writeTempFile = async content => {
      const fsPath = Path.join(
        os.tmpdir(),
        `linked-files-handler-test-${crypto.randomUUID()}`
      )
      await fs.promises.writeFile(fsPath, content)
      ctx.tempFiles.push(fsPath)
      return fsPath
    }
    ctx.FileWriter = {
      promises: {
        writeStreamToDisk: sinon
          .stub()
          .callsFake(async () => await ctx.writeTempFile(ctx.streamContent)),
        writeContentToDisk: sinon
          .stub()
          .callsFake(async (_key, content) => await ctx.writeTempFile(content)),
      },
    }
    ctx.EditorController = {
      promises: { upsertFile: sinon.stub().resolves({ _id: 'new-file-id' }) },
    }
    ctx.HistoryManager = {
      promises: {
        getHistoryId: sinon.stub().resolves(HISTORY_ID),
        copyBlob: sinon.stub().resolves(),
      },
    }
    // Stubbed below the blob store, so whether history holds the file as a doc
    // is the store's own answer.
    ctx.historyV1Client = {
      putBlobFromFile: sinon.stub().resolves(),
    }
    ctx.setContent = sinon.stub().resolves({ status: 'applied', version: 4 })
    ctx.streamContent = CONTENT

    vi.doMock('../../../../app/src/models/Project', () => ({
      Project: ctx.Project,
    }))
    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))
    vi.doMock('../../../../app/src/infrastructure/FileWriter', () => ({
      default: ctx.FileWriter,
    }))
    vi.doMock('../../../../app/src/Features/Editor/EditorController', () => ({
      default: ctx.EditorController,
    }))
    vi.doMock('../../../../app/src/Features/Project/ProjectLocator', () => ({
      default: {},
    }))
    vi.doMock(
      '../../../../app/src/Features/History/HistoryManager.mjs',
      () => ({
        default: ctx.HistoryManager,
      })
    )
    vi.doMock(
      '../../../../app/src/Features/History/HistoryOTContentManager.mjs',
      () => ({ setContent: ctx.setContent })
    )
    vi.doMock(
      '../../../../app/src/Features/History/HistoryV1Client.mjs',
      () => ({
        default: ctx.historyV1Client,
        client: ctx.historyV1Client,
      })
    )

    ctx.LinkedFilesHandler = (await import(modulePath)).default
  })

  afterEach(async function (ctx) {
    for (const fsPath of ctx.tempFiles) {
      await fs.promises.unlink(fsPath).catch(() => {})
    }
  })

  describe('getSourceProject', function () {
    describe('with a source_project_id', function () {
      it('rejects a source_project_id that is not a string', async function (ctx) {
        const error = await getRejection(
          ctx.LinkedFilesHandler.promises.getSourceProject({
            source_project_id: { _id: ctx.projectId, other: { $regex: '^6' } },
            source_entity_path: 'main.tex',
          })
        )
        expect(error?.name).to.equal('BadDataError')
        expect(ctx.ProjectGetter.promises.getProject).to.not.have.been.called
      })

      it('rejects a non-ObjectId string', async function (ctx) {
        const error = await getRejection(
          ctx.LinkedFilesHandler.promises.getSourceProject({
            source_project_id: 'not-an-object-id',
            source_entity_path: 'main.tex',
          })
        )
        expect(error?.name).to.equal('BadDataError')
        expect(ctx.ProjectGetter.promises.getProject).to.not.have.been.called
      })

      it('passes a valid ObjectId string through to getProject', async function (ctx) {
        const project = await ctx.LinkedFilesHandler.promises.getSourceProject({
          source_project_id: ctx.projectId,
          source_entity_path: 'main.tex',
        })
        expect(project).to.equal(ctx.project)
        expect(ctx.ProjectGetter.promises.getProject).to.have.been.calledWith(
          ctx.projectId
        )
      })

      it('rejects with ProjectNotFoundError when no project matches', async function (ctx) {
        ctx.ProjectGetter.promises.getProject.resolves(null)
        const error = await getRejection(
          ctx.LinkedFilesHandler.promises.getSourceProject({
            source_project_id: ctx.projectId,
            source_entity_path: 'main.tex',
          })
        )
        expect(error?.name).to.equal('ProjectNotFoundError')
      })
    })

    describe('with a v1_source_doc_id', function () {
      it('rejects a v1_source_doc_id that is not a string or number', async function (ctx) {
        const error = await getRejection(
          ctx.LinkedFilesHandler.promises.getSourceProject({
            v1_source_doc_id: { other: '1' },
            source_entity_path: 'main.tex',
          })
        )
        expect(error?.name).to.equal('BadDataError')
        expect(ctx.Project.findOne).to.not.have.been.called
      })

      it('passes a numeric id through to Project.findOne', async function (ctx) {
        ctx.Project.findOne.returns({
          exec: sinon.stub().resolves(ctx.project),
        })
        const project = await ctx.LinkedFilesHandler.promises.getSourceProject({
          v1_source_doc_id: 1234,
          source_entity_path: 'main.tex',
        })
        expect(project).to.equal(ctx.project)
        expect(ctx.Project.findOne).to.have.been.calledWith({
          'overleaf.id': 1234,
        })
      })
    })
  })

  describe('with a parent folder as the destination', function () {
    beforeEach(function (ctx) {
      ctx.destination = { parentFolderId: 'parent-folder-id' }
    })

    it('upserts a stream into the project tree', async function (ctx) {
      const file = await ctx.LinkedFilesHandler.promises.importFromStream(
        ctx.projectId,
        Readable.from([CONTENT]),
        ctx.linkedFileData,
        'linked.bib',
        ctx.destination,
        ctx.userId
      )

      expect(file).to.deep.equal({ _id: 'new-file-id' })
      expect(ctx.EditorController.promises.upsertFile).to.have.been.calledWith(
        ctx.projectId,
        'parent-folder-id',
        'linked.bib',
        ctx.tempFiles[0],
        ctx.linkedFileData,
        'upload',
        ctx.userId
      )
      expect(ctx.setContent).to.not.have.been.called
    })

    it('upserts content into the project tree', async function (ctx) {
      await ctx.LinkedFilesHandler.promises.importContent(
        ctx.projectId,
        CONTENT,
        ctx.linkedFileData,
        'linked.bib',
        ctx.destination,
        ctx.userId
      )

      expect(ctx.EditorController.promises.upsertFile).to.have.been.calledWith(
        ctx.projectId,
        'parent-folder-id',
        'linked.bib',
        ctx.tempFiles[0],
        ctx.linkedFileData,
        'upload',
        ctx.userId
      )
      expect(ctx.setContent).to.not.have.been.called
    })
  })

  describe('with a pathname as the destination', function () {
    beforeEach(function (ctx) {
      ctx.destination = { pathname: PATHNAME, baseVersion: BASE_VERSION }
      ctx.importContent = () =>
        ctx.LinkedFilesHandler.promises.importContent(
          ctx.projectId,
          CONTENT,
          ctx.linkedFileData,
          'linked.bib',
          ctx.destination,
          ctx.userId
        )
      ctx.importFromStream = () =>
        ctx.LinkedFilesHandler.promises.importFromStream(
          ctx.projectId,
          Readable.from([ctx.streamContent]),
          ctx.linkedFileData,
          'linked.bib',
          ctx.destination,
          ctx.userId
        )
    })

    it('uploads the blob and commits it at the pathname', async function (ctx) {
      const file = await ctx.importContent()

      expect(file).to.deep.equal({ _id: null })
      expect(ctx.historyV1Client.putBlobFromFile).to.have.been.calledWith(
        HISTORY_ID,
        gitBlobHash(CONTENT),
        ctx.tempFiles[0]
      )
      expect(ctx.setContent).to.have.been.calledOnce
      const [projectId, historyId, pathname, opts] =
        ctx.setContent.firstCall.args
      expect(projectId).to.equal(ctx.projectId)
      expect(historyId).to.equal(HISTORY_ID)
      expect(pathname).to.equal(PATHNAME)
      expect(opts.blob.getHash()).to.equal(gitBlobHash(CONTENT))
      expect(opts.blob.getByteLength()).to.equal(CONTENT.length)
      expect(opts.blob.getStringLength()).to.equal(CONTENT.length)
      expect(opts.metadata).to.equal(ctx.linkedFileData)
      expect(opts.userId).to.equal(ctx.userId)
      expect(opts.source).to.equal('upload')
      expect(opts.baseVersion).to.equal(BASE_VERSION)
      expect(ctx.EditorController.promises.upsertFile).to.not.have.been.called
    })

    it('uploads a stream to the pathname', async function (ctx) {
      await ctx.importFromStream()

      expect(ctx.historyV1Client.putBlobFromFile).to.have.been.calledWith(
        HISTORY_ID,
        gitBlobHash(CONTENT),
        ctx.tempFiles[0]
      )
      expect(ctx.setContent.firstCall.args[2]).to.equal(PATHNAME)
    })

    it('records no string length for content that is not editable', async function (ctx) {
      ctx.streamContent = BINARY_CONTENT
      await ctx.importFromStream()

      const { blob } = ctx.setContent.firstCall.args[3]
      expect(blob.getHash()).to.equal(gitBlobHash(BINARY_CONTENT))
      expect(blob.getByteLength()).to.equal(BINARY_CONTENT.byteLength)
      expect(blob.getStringLength()).to.be.undefined
    })

    it('removes the temporary file', async function (ctx) {
      await ctx.importContent()

      await expect(fs.promises.stat(ctx.tempFiles[0])).to.be.rejected
    })

    it('commits nothing when the upload fails', async function (ctx) {
      ctx.historyV1Client.putBlobFromFile.rejects(new Error('socket hang up'))

      await expect(ctx.importContent()).to.be.rejectedWith('socket hang up')
      expect(ctx.setContent).to.not.have.been.called
    })
  })

  describe('importBlobFromHistory', function () {
    beforeEach(function (ctx) {
      ctx.hash = gitBlobHash(CONTENT)
      ctx.importBlobFromHistory = sourceFile =>
        ctx.LinkedFilesHandler.promises.importBlobFromHistory(
          ctx.projectId,
          SOURCE_HISTORY_ID,
          sourceFile,
          ctx.linkedFileData,
          { pathname: PATHNAME, baseVersion: BASE_VERSION },
          ctx.userId
        )
    })

    it('copies the blob of an editable file', async function (ctx) {
      const file = await ctx.importBlobFromHistory(
        File.fromRaw({ hash: ctx.hash, stringLength: CONTENT.length })
      )

      expect(file).to.deep.equal({ _id: null })
      expect(ctx.HistoryManager.promises.copyBlob).to.have.been.calledWith(
        SOURCE_HISTORY_ID,
        HISTORY_ID,
        ctx.hash
      )
      const [projectId, historyId, pathname, opts] =
        ctx.setContent.firstCall.args
      expect(projectId).to.equal(ctx.projectId)
      expect(historyId).to.equal(HISTORY_ID)
      expect(pathname).to.equal(PATHNAME)
      expect(opts.blob.getHash()).to.equal(ctx.hash)
      expect(opts.blob.getStringLength()).to.equal(CONTENT.length)
      expect(opts.metadata).to.equal(ctx.linkedFileData)
      expect(opts.source).to.equal('upload')
      expect(opts.baseVersion).to.equal(BASE_VERSION)
    })

    it('copies the blob of a file that is not editable', async function (ctx) {
      await ctx.importBlobFromHistory(
        File.fromRaw({ hash: ctx.hash, byteLength: 4096 })
      )

      const { blob } = ctx.setContent.firstCall.args[3]
      expect(blob.getByteLength()).to.equal(4096)
      expect(blob.getStringLength()).to.be.undefined
    })

    it('reads nothing from the source project', async function (ctx) {
      await ctx.importBlobFromHistory(
        File.fromRaw({ hash: ctx.hash, stringLength: CONTENT.length })
      )

      expect(ctx.historyV1Client.putBlobFromFile).to.not.have.been.called
      expect(ctx.FileWriter.promises.writeStreamToDisk).to.not.have.been.called
      expect(ctx.FileWriter.promises.writeContentToDisk).to.not.have.been.called
    })
  })
})
