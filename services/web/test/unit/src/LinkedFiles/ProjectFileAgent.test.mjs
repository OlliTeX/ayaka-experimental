import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import { Readable } from 'node:stream'
import { HistoryV1Client } from '@overleaf/editor-core/lib/client'

const modulePath =
  '../../../../app/src/Features/LinkedFiles/ProjectFileAgent.mjs'

const SOURCE_BLOB_HASH = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const SOURCE_CONTENT = 'source content'
const RANGES_BLOB_HASH = 'b1b2c3d4e5f60718293a4b5c6d7e8f9012345678'

function rawChunk(files, changes = []) {
  return {
    chunk: {
      history: { snapshot: { files }, changes },
      startVersion: 0,
    },
  }
}

describe('ProjectFileAgent', function () {
  beforeEach(async function (ctx) {
    ctx.projectId = 'project-id'
    ctx.fileName = 'linked-file.txt'
    ctx.destination = { parentFolderId: 'parent-folder-id' }
    ctx.userId = 'user-id'
    ctx.linkedFileData = {
      provider: 'project_file',
      source_project_id: 'source-project-id',
      source_entity_path: '/test.txt',
    }
    ctx.sourceProject = {
      _id: 'source-project-id',
      name: 'source project',
      overleaf: { history: { id: 'source-history-id' } },
    }
    ctx.file = { _id: 'new-file-id' }
    ctx.blobStoreHashes = []
    ctx.rangesBlobs = {}

    ctx.AuthorizationManager = {
      promises: { canUserReadProject: sinon.stub().resolves(true) },
    }
    ctx.ProjectLocator = {
      promises: { findElementByPath: sinon.stub() },
    }
    ctx.DocstoreManager = {
      promises: {
        getDoc: sinon.stub().resolves({ lines: ['source', 'content'] }),
      },
    }
    ctx.DocumentUpdaterHandler = {
      promises: { flushProjectToMongo: sinon.stub().resolves() },
    }
    ctx.LinkedFilesHandler = {
      getSourceProject: sinon.stub(),
      promises: {
        getSourceProject: sinon.stub().resolves(ctx.sourceProject),
        importContent: sinon.stub().resolves(ctx.file),
        importFromStream: sinon.stub().resolves(ctx.file),
        importBlobFromHistory: sinon.stub().resolves({ _id: null }),
      },
    }
    ctx.HistoryManager = {
      promises: {
        flushProject: sinon.stub().resolves(),
        requestBlob: sinon
          .stub()
          .resolves({ stream: Readable.from([SOURCE_CONTENT]) }),
      },
    }
    ctx.historyClient = {
      getLatestChunk: sinon.stub(),
      getAllChangesSince: sinon.stub().resolves([]),
      // The chunk fold is the library's, over the stubbed chunk read: what a
      // test says about a chunk is then what the code under test sees.
      getHeadSnapshot: historyId =>
        HistoryV1Client.prototype.getHeadSnapshot.call(
          ctx.historyClient,
          historyId
        ),
    }

    vi.doMock(
      '../../../../app/src/Features/Authorization/AuthorizationManager.mjs',
      () => ({ default: ctx.AuthorizationManager })
    )
    vi.doMock(
      '../../../../app/src/Features/Project/ProjectLocator.mjs',
      () => ({
        default: ctx.ProjectLocator,
      })
    )
    vi.doMock(
      '../../../../app/src/Features/Docstore/DocstoreManager.mjs',
      () => ({ default: ctx.DocstoreManager })
    )
    vi.doMock(
      '../../../../app/src/Features/DocumentUpdater/DocumentUpdaterHandler.mjs',
      () => ({ default: ctx.DocumentUpdaterHandler })
    )
    vi.doMock(
      '../../../../app/src/Features/LinkedFiles/LinkedFilesHandler.mjs',
      () => ({ default: ctx.LinkedFilesHandler })
    )
    vi.doMock(
      '../../../../app/src/Features/History/HistoryManager.mjs',
      () => ({ default: ctx.HistoryManager })
    )
    vi.doMock(
      '../../../../app/src/Features/History/HistoryV1Client.mjs',
      () => ({ default: ctx.historyClient })
    )
    vi.doMock(
      '../../../../app/src/Features/History/HistoryBlobStore.mjs',
      () => ({
        default: class {
          constructor(historyId) {
            ctx.blobStoreHistoryId = historyId
          }

          async getString(hash) {
            ctx.blobStoreHashes.push(hash)
            return SOURCE_CONTENT
          }

          async getObject(hash) {
            ctx.blobStoreHashes.push(hash)
            return ctx.rangesBlobs[hash]
          }
        },
      })
    )
    // From the same module graph as the module under test, so instanceof
    // checks agree.
    ctx.Errors = (
      await import('../../../../app/src/Features/Errors/Errors.js')
    ).default
    ctx.LinkedFilesErrors = (
      await import('../../../../app/src/Features/LinkedFiles/LinkedFilesErrors.mjs')
    ).default
    ctx.ProjectFileAgent = (await import(modulePath)).default
    ctx.createLinkedFile = () =>
      ctx.ProjectFileAgent.promises.createLinkedFile(
        ctx.projectId,
        ctx.linkedFileData,
        ctx.fileName,
        ctx.destination,
        ctx.userId,
        ctx.historySource
      )
  })

  describe('_canCreate', function () {
    it('rejects v1 source doc ids', function (ctx) {
      expect(
        ctx.ProjectFileAgent._canCreate({ v1_source_doc_id: 1234 })
      ).to.equal(false)
      expect(
        ctx.ProjectFileAgent._canCreate({ source_project_id: 'id' })
      ).to.equal(true)
    })
  })

  describe('createLinkedFile', function () {
    it('refuses to create a linked file with a v1 source doc id', async function (ctx) {
      ctx.linkedFileData = {
        provider: 'project_file',
        v1_source_doc_id: 1234,
        source_entity_path: '/test.txt',
      }
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.AccessDeniedError
      )
    })

    it('refuses to read a source project the user cannot access', async function (ctx) {
      ctx.AuthorizationManager.promises.canUserReadProject.resolves(false)
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.AccessDeniedError
      )
    })

    it('refuses to import without a source entity path', async function (ctx) {
      delete ctx.linkedFileData.source_entity_path
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.BadDataError
      )
    })
  })

  describe('with the source in the project tree', function () {
    beforeEach(function (ctx) {
      ctx.historySource = false
    })

    it('imports the content of a doc', async function (ctx) {
      ctx.ProjectLocator.promises.findElementByPath.resolves({
        element: { _id: 'source-doc-id' },
        type: 'doc',
      })

      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(
        ctx.DocumentUpdaterHandler.promises.flushProjectToMongo
      ).to.have.been.calledWith('source-project-id')
      expect(
        ctx.ProjectLocator.promises.findElementByPath
      ).to.have.been.calledWith({
        project_id: 'source-project-id',
        path: '/test.txt',
        exactCaseMatch: true,
      })
      expect(
        ctx.LinkedFilesHandler.promises.importContent
      ).to.have.been.calledWith(
        ctx.projectId,
        'source\ncontent',
        ctx.linkedFileData,
        ctx.fileName,
        ctx.destination,
        ctx.userId
      )
    })

    it('imports the content of a file from its blob', async function (ctx) {
      ctx.ProjectLocator.promises.findElementByPath.resolves({
        element: { _id: 'source-file-id', hash: SOURCE_BLOB_HASH },
        type: 'file',
      })

      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(ctx.HistoryManager.promises.requestBlob).to.have.been.calledWith(
        'source-history-id',
        SOURCE_BLOB_HASH
      )
      expect(ctx.LinkedFilesHandler.promises.importFromStream).to.have.been
        .called
    })

    it('reports a missing source file', async function (ctx) {
      ctx.ProjectLocator.promises.findElementByPath.rejects(
        new ctx.Errors.NotFoundError()
      )
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.SourceFileNotFoundError
      )
    })

    it('reports a source path that is a folder', async function (ctx) {
      ctx.ProjectLocator.promises.findElementByPath.resolves({
        element: { _id: 'source-folder-id' },
        type: 'folder',
      })
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.BadEntityTypeError
      )
    })

    it('does not read from history', async function (ctx) {
      ctx.ProjectLocator.promises.findElementByPath.resolves({
        element: { _id: 'source-doc-id' },
        type: 'doc',
      })
      await ctx.createLinkedFile()

      expect(ctx.HistoryManager.promises.flushProject).to.not.have.been.called
      expect(ctx.historyClient.getLatestChunk).to.not.have.been.called
    })
  })

  describe('with the source in the history snapshot', function () {
    beforeEach(function (ctx) {
      ctx.historySource = true
      ctx.historyClient.getLatestChunk.resolves(
        rawChunk({
          'test.txt': {
            hash: SOURCE_BLOB_HASH,
            stringLength: SOURCE_CONTENT.length,
          },
        })
      )
    })

    it('flushes the source project into history before reading it', async function (ctx) {
      await ctx.createLinkedFile()

      expect(
        ctx.DocumentUpdaterHandler.promises.flushProjectToMongo
      ).to.have.been.calledWith('source-project-id')
      expect(ctx.HistoryManager.promises.flushProject).to.have.been.calledWith(
        'source-project-id'
      )
      expect(ctx.historyClient.getLatestChunk).to.have.been.calledWith(
        'source-history-id'
      )
      expect(
        ctx.HistoryManager.promises.flushProject
      ).to.have.been.calledBefore(ctx.historyClient.getLatestChunk)
    })

    it('does not look up the source path in the project tree', async function (ctx) {
      await ctx.createLinkedFile()

      expect(ctx.ProjectLocator.promises.findElementByPath).to.not.have.been
        .called
    })

    it('reads from history for a source project whose tree is in history', async function (ctx) {
      ctx.historySource = false
      ctx.sourceProject.overleaf.history.otMigrationStage = 11

      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(ctx.ProjectLocator.promises.findElementByPath).to.not.have.been
        .called
      expect(ctx.historyClient.getLatestChunk).to.have.been.calledWith(
        'source-history-id'
      )
    })

    it('imports the content of an editable file', async function (ctx) {
      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(ctx.blobStoreHistoryId).to.equal('source-history-id')
      expect(ctx.blobStoreHashes).to.deep.equal([SOURCE_BLOB_HASH])
      expect(
        ctx.LinkedFilesHandler.promises.importContent
      ).to.have.been.calledWith(
        ctx.projectId,
        SOURCE_CONTENT,
        ctx.linkedFileData,
        ctx.fileName,
        ctx.destination,
        ctx.userId
      )
      expect(ctx.HistoryManager.promises.requestBlob).to.not.have.been.called
    })

    it('streams the blob of a file that is not editable', async function (ctx) {
      ctx.historyClient.getLatestChunk.resolves(
        rawChunk({
          'test.txt': {
            hash: SOURCE_BLOB_HASH,
            byteLength: SOURCE_CONTENT.length,
          },
        })
      )

      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(ctx.HistoryManager.promises.requestBlob).to.have.been.calledWith(
        'source-history-id',
        SOURCE_BLOB_HASH
      )
      expect(ctx.LinkedFilesHandler.promises.importFromStream).to.have.been
        .called
      expect(ctx.LinkedFilesHandler.promises.importContent).to.not.have.been
        .called
      expect(ctx.blobStoreHashes).to.deep.equal([])
    })

    it('imports the content of a file with pending edits', async function (ctx) {
      ctx.historyClient.getLatestChunk.resolves(
        rawChunk(
          {
            'test.txt': {
              hash: SOURCE_BLOB_HASH,
              stringLength: SOURCE_CONTENT.length,
            },
          },
          [
            {
              operations: [
                {
                  pathname: 'test.txt',
                  textOperation: ['edited ', SOURCE_CONTENT.length],
                },
              ],
              timestamp: '2026-08-11T09:00:00.000Z',
            },
          ]
        )
      )

      expect(await ctx.createLinkedFile()).to.equal('new-file-id')

      expect(ctx.blobStoreHistoryId).to.equal('source-history-id')
      expect(ctx.blobStoreHashes).to.deep.equal([SOURCE_BLOB_HASH])
      expect(
        ctx.LinkedFilesHandler.promises.importContent
      ).to.have.been.calledWith(
        ctx.projectId,
        `edited ${SOURCE_CONTENT}`,
        ctx.linkedFileData,
        ctx.fileName,
        ctx.destination,
        ctx.userId
      )
      expect(ctx.HistoryManager.promises.requestBlob).to.not.have.been.called
    })

    it('accepts a source path without a leading slash', async function (ctx) {
      ctx.linkedFileData.source_entity_path = 'test.txt'
      expect(await ctx.createLinkedFile()).to.equal('new-file-id')
    })

    it('reports a missing source file', async function (ctx) {
      ctx.linkedFileData.source_entity_path = '/other.txt'
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.SourceFileNotFoundError
      )
    })

    it('reports a source path that is a folder', async function (ctx) {
      ctx.historyClient.getLatestChunk.resolves(
        rawChunk({
          'folder/test.txt': {
            hash: SOURCE_BLOB_HASH,
            stringLength: SOURCE_CONTENT.length,
          },
        })
      )
      ctx.linkedFileData.source_entity_path = '/folder'
      await expect(ctx.createLinkedFile()).to.be.rejectedWith(
        ctx.LinkedFilesErrors.BadEntityTypeError
      )
    })

    describe('with a pathname as the destination', function () {
      beforeEach(function (ctx) {
        ctx.destination = { pathname: 'refs/linked.bib', baseVersion: 7 }
      })

      it('copies the blob of an editable file', async function (ctx) {
        expect(await ctx.createLinkedFile()).to.equal(null)

        expect(
          ctx.LinkedFilesHandler.promises.importBlobFromHistory
        ).to.have.been.calledWith(
          ctx.projectId,
          'source-history-id',
          sinon.match.any,
          ctx.linkedFileData,
          ctx.destination,
          ctx.userId
        )
        const sourceFile =
          ctx.LinkedFilesHandler.promises.importBlobFromHistory.firstCall
            .args[2]
        expect(sourceFile.getHash()).to.equal(SOURCE_BLOB_HASH)
        expect(ctx.blobStoreHashes).to.deep.equal([])
        expect(ctx.HistoryManager.promises.requestBlob).to.not.have.been.called
        expect(ctx.LinkedFilesHandler.promises.importContent).to.not.have.been
          .called
      })

      it('reads a file whose blob may hold tracked-deleted text', async function (ctx) {
        ctx.rangesBlobs[RANGES_BLOB_HASH] = {
          comments: [],
          trackedChanges: [
            {
              range: { pos: 0, length: 'source '.length },
              tracking: {
                type: 'delete',
                userId: 'author-id',
                ts: '2026-08-11T09:00:00.000Z',
              },
            },
          ],
        }
        ctx.historyClient.getLatestChunk.resolves(
          rawChunk({
            'test.txt': {
              hash: SOURCE_BLOB_HASH,
              stringLength: SOURCE_CONTENT.length,
              rangesHash: RANGES_BLOB_HASH,
            },
          })
        )

        await ctx.createLinkedFile()

        expect(ctx.LinkedFilesHandler.promises.importBlobFromHistory).to.not
          .have.been.called
        expect(
          ctx.LinkedFilesHandler.promises.importContent
        ).to.have.been.calledWith(
          ctx.projectId,
          'content',
          ctx.linkedFileData,
          ctx.fileName,
          ctx.destination,
          ctx.userId
        )
      })

      it('copies the blob of a file that is not editable', async function (ctx) {
        ctx.historyClient.getLatestChunk.resolves(
          rawChunk({
            'test.txt': {
              hash: SOURCE_BLOB_HASH,
              byteLength: SOURCE_CONTENT.length,
            },
          })
        )

        await ctx.createLinkedFile()

        expect(ctx.LinkedFilesHandler.promises.importBlobFromHistory).to.have
          .been.called
        expect(ctx.LinkedFilesHandler.promises.importFromStream).to.not.have
          .been.called
      })

      it('imports the content of a file with pending edits', async function (ctx) {
        ctx.historyClient.getLatestChunk.resolves(
          rawChunk(
            {
              'test.txt': {
                hash: SOURCE_BLOB_HASH,
                stringLength: SOURCE_CONTENT.length,
              },
            },
            [
              {
                operations: [
                  {
                    pathname: 'test.txt',
                    textOperation: ['edited ', SOURCE_CONTENT.length],
                  },
                ],
                timestamp: '2026-08-11T09:00:00.000Z',
              },
            ]
          )
        )

        await ctx.createLinkedFile()

        expect(ctx.LinkedFilesHandler.promises.importBlobFromHistory).to.not
          .have.been.called
        expect(
          ctx.LinkedFilesHandler.promises.importContent
        ).to.have.been.calledWith(
          ctx.projectId,
          `edited ${SOURCE_CONTENT}`,
          ctx.linkedFileData,
          ctx.fileName,
          ctx.destination,
          ctx.userId
        )
      })
    })

    it('reads the snapshot when refreshing too', async function (ctx) {
      expect(
        await ctx.ProjectFileAgent.promises.refreshLinkedFile(
          ctx.projectId,
          ctx.linkedFileData,
          ctx.fileName,
          ctx.destination,
          ctx.userId,
          true
        )
      ).to.equal('new-file-id')

      expect(ctx.HistoryManager.promises.flushProject).to.have.been.calledWith(
        'source-project-id'
      )
    })
  })
})
