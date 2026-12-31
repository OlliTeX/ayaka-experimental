// TODO: This file was created by bulk-decaffeinate.
// Fix any style issues and re-enable lint.
/*
 * decaffeinate suggestions:
 * DS206: Consider reworking classes to avoid initClass
 * Full docs: https://github.com/decaffeinate/decaffeinate/blob/master/docs/suggestions.md
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'
import Path from 'node:path'
import MockRequest from '../helpers/MockRequest.mjs'
import MockResponse from '../helpers/MockResponse.mjs'
import ArchiveErrors from '../../../../app/src/Features/Uploads/ArchiveErrors.mjs'
import { HISTORY_FILE_TREE_STAGE } from '@overleaf/editor-core'
import {
  InvalidParamsError,
  InvalidRequestError,
  setReqValidationModeForTests,
  z,
} from '@overleaf/validation-tools'
import { asZodError } from '@overleaf/validation-tools/testUtils.js'
import {
  FileTooLargeError,
  DocumentConversionError,
  InvalidNameError,
  TooManyFilesError,
} from '../../../../app/src/Features/Errors/Errors.js'

vi.mock('../../../../app/src/Features/Errors/Errors.js', () =>
  vi.importActual('../../../../app/src/Features/Errors/Errors.js')
)

const modulePath =
  '../../../../app/src/Features/Uploads/ProjectUploadController.mjs'

// A minimal but schema-valid multer file object (zz.uploadedFile()), keyed
// off the temp path used throughout these tests.
function uploadedFile(path) {
  return {
    fieldname: 'qqfile',
    originalname: Path.basename(path),
    encoding: '7bit',
    mimetype: 'application/octet-stream',
    size: 1234,
    destination: Path.dirname(path),
    filename: Path.basename(path),
    path,
  }
}

describe('ProjectUploadController', function () {
  beforeEach(async function (ctx) {
    let Timer
    ctx.req = new MockRequest(vi)
    ctx.res = new MockResponse(vi)
    ctx.user_id = 'user-id-123'
    ctx.metrics = {
      Timer: (Timer = (function () {
        Timer = class Timer {
          static initClass() {
            this.prototype.done = sinon.stub()
          }
        }
        Timer.initClass()
        return Timer
      })()),
    }
    ctx.SessionManager = {
      getLoggedInUserId: sinon.stub().returns(ctx.user_id),
    }
    ctx.ProjectLocator = {
      promises: {},
    }
    ctx.EditorController = {
      promises: {},
    }
    ctx.ProjectOptionsHandler = {
      promises: {
        setCompiler: sinon.stub().resolves(),
      },
    }
    ctx.DocumentConversionManager = {
      promises: {
        convertDocumentToLaTeXZipArchive: sinon.stub(),
      },
    }

    vi.doMock(
      '../../../../app/src/Features/History/HistoryV1Client.mjs',

      () => ({ default: (ctx.historyClient = {}) })
    )

    vi.doMock(
      '../../../../app/src/Features/History/EditorChange.mjs',

      () =>
        (ctx.EditorChange = {
          applyEditorChange: sinon.stub(),
          editorChangeSchema: z.any(),
        })
    )

    ctx.multerUploadHandler = sinon.stub().returns({ single: sinon.stub() })
    vi.doMock('../../../../app/src/infrastructure/Multer.mjs', () => ({
      multer: { MulterError: class MulterError extends Error {} },
      multerUploadHandler: ctx.multerUploadHandler,
    }))

    ctx.settings = {
      path: { uploadFolder: '/tmp/uploads' },
      maxUploadSize: 50 * 1024 * 1024,
    }
    vi.doMock('@overleaf/settings', () => ({
      default: ctx.settings,
    }))

    vi.doMock(
      '../../../../app/src/Features/Uploads/ProjectUploadManager',
      () => ({
        default: (ctx.ProjectUploadManager = { promises: {} }),
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Uploads/FileSystemImportManager',
      () => ({
        default: (ctx.FileSystemImportManager = {}),
      })
    )

    vi.doMock('@overleaf/metrics', () => ({
      default: ctx.metrics,
    }))

    vi.doMock(
      '../../../../app/src/Features/Authentication/SessionManager',
      () => ({
        default: ctx.SessionManager,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Uploads/ArchiveErrors',
      () => ArchiveErrors
    )

    vi.doMock('../../../../app/src/Features/Project/ProjectLocator', () => ({
      default: ctx.ProjectLocator,
    }))

    ctx.ProjectGetter = {
      promises: {
        getProject: sinon.stub().resolves((ctx.project = {})),
      },
    }
    vi.doMock('../../../../app/src/Features/Project/ProjectGetter', () => ({
      default: ctx.ProjectGetter,
    }))

    ctx.ProjectHelper = {
      isTrackChangesEnabledForUser: sinon.stub().returns(false),
    }
    vi.doMock('../../../../app/src/Features/Project/ProjectHelper', () => ({
      default: ctx.ProjectHelper,
    }))

    ctx.TpdsProjectFlusher = {
      promises: {
        flushProjectToTpds: sinon.stub().resolves(),
      },
    }
    vi.doMock(
      '../../../../app/src/Features/ThirdPartyDataStore/TpdsProjectFlusher',
      () => ({
        default: ctx.TpdsProjectFlusher,
      })
    )

    vi.doMock('../../../../app/src/Features/Editor/EditorController', () => ({
      default: ctx.EditorController,
    }))

    vi.doMock(
      '../../../../app/src/Features/Project/ProjectOptionsHandler',
      () => ({
        default: ctx.ProjectOptionsHandler,
      })
    )

    vi.doMock(
      '../../../../app/src/Features/Uploads/DocumentConversionManager.mjs',
      () => ({
        default: ctx.DocumentConversionManager,
      })
    )

    ctx.AnalyticsManager = {
      recordEventForSession: sinon.stub(),
      recordEventForUserInBackground: sinon.stub(),
    }
    vi.doMock(
      '../../../../app/src/Features/Analytics/AnalyticsManager.mjs',
      () => ({
        default: ctx.AnalyticsManager,
      })
    )

    vi.doMock('node:fs', () => ({
      default: (ctx.fs = {}),
    }))

    vi.doMock('node:fs/promises', () => ({
      default: (ctx.fsPromises = {}),
    }))

    ctx.Modules = {
      promises: { hooks: { fire: sinon.stub().resolves([]) } },
    }
    vi.doMock('../../../../app/src/infrastructure/Modules', () => ({
      default: ctx.Modules,
    }))

    ctx.otMigrationStageForNewProject = sinon.stub().resolves(undefined)
    vi.doMock(
      '../../../../app/src/Features/History/HistoryOTCreation.mjs',
      () => ({
        otMigrationStageForNewProject: ctx.otMigrationStageForNewProject,
      })
    )

    ctx.ProjectUploadController = (await import(modulePath)).default
  })

  afterEach(function () {
    setReqValidationModeForTests(null)
  })

  describe('upload limits', function () {
    it('passes the configured 50 MiB limit to both upload handlers', function (ctx) {
      expect(ctx.multerUploadHandler.callCount).toBe(2)
      for (const call of ctx.multerUploadHandler.getCalls()) {
        expect(call.args[0].limits.fileSize).toBe(50 * 1024 * 1024)
      }
    })
  })

  describe('uploadProject', function () {
    beforeEach(function (ctx) {
      ctx.path = '/path/to/file/on/disk.zip'
      ctx.fileName = 'filename.zip'
      ctx.req.file = uploadedFile(ctx.path)
      ctx.req.body = {
        name: ctx.fileName,
      }
      ctx.req.session = {
        user: {
          _id: ctx.user_id,
        },
      }
      ctx.project = { _id: (ctx.project_id = '507f191e810c19729de860ea') }

      ctx.fs.unlink = sinon.stub()
      ctx.fsPromises.unlink = sinon.stub().resolves()
    })

    describe('successfully', function () {
      beforeEach(async function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(null, ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
      })

      it('should create a project owned by the logged in user', function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(ctx.user_id)
          .should.equal(true)
      })

      it('should create a project with the same name as the zip archive', function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(sinon.match.any, 'filename', sinon.match.any)
          .should.equal(true)
      })

      it('should create a project from the zip archive', function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(sinon.match.any, sinon.match.any, ctx.path)
          .should.equal(true)
      })

      it('should create the project with no workspace attributes', function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(sinon.match.any, sinon.match.any, sinon.match.any, {
            segmentation: { source: 'upload' },
          })
          .should.equal(true)
      })

      it('should return a successful response to the FileUploader client', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: true,
            project_id: ctx.project_id,
          })
        )
      })

      it('should record the time taken to do the upload', function (ctx) {
        ctx.metrics.Timer.prototype.done.called.should.equal(true)
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('with an OT migration stage for the new project', function () {
      beforeEach(async function (ctx) {
        ctx.otMigrationStageForNewProject.resolves(HISTORY_FILE_TREE_STAGE)
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(null, ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
      })

      it('should create the project at that stage', function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(
            sinon.match.any,
            sinon.match.any,
            sinon.match.any,
            { segmentation: { source: 'upload' } },
            { otMigrationStage: HISTORY_FILE_TREE_STAGE }
          )
          .should.equal(true)
      })
    })

    describe('when ProjectUploadManager.createProjectFromZipArchive fails', function () {
      beforeEach(async function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(new Error('Something went wrong'), ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
      })

      it('should return a failed response to the FileUploader client', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({ success: false, error: 'upload_failed' })
        )
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('when ProjectUploadManager.createProjectFromZipArchive reports the file as invalid', function () {
      beforeEach(async function (ctx) {
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(new ArchiveErrors.ZipContentsTooLargeError(), ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
      })

      it('should return the reported error to the FileUploader client', function (ctx) {
        expect(JSON.parse(ctx.res.body)).to.deep.equal({
          success: false,
          error: 'zip_contents_too_large',
        })
      })

      it("should return an 'unprocessable entity' status code", function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('with a workspaceId', function () {
      beforeEach(function (ctx) {
        ctx.workspaceId = '507f191e810c19729de860ec'
        ctx.req.query = { workspaceId: ctx.workspaceId }
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(null, ctx.project)
      })

      it('validates the workspace via the getWorkspaceForUser hook', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon
          .stub()
          .resolves([{ _id: ctx.workspaceId }])
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        ctx.Modules.promises.hooks.fire
          .calledWith('getWorkspaceForUser', ctx.user_id, ctx.workspaceId)
          .should.equal(true)
      })

      it('creates the project with workspace_ref set to the resolved workspace', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon
          .stub()
          .resolves([{ _id: ctx.workspaceId }])
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        ctx.ProjectUploadManager.createProjectFromZipArchive
          .calledWith(sinon.match.any, sinon.match.any, sinon.match.any, {
            workspace_ref: ctx.workspaceId,
            segmentation: { source: 'upload' },
          })
          .should.equal(true)
      })

      it('responds with 403 and does not create a project when the caller is not a workspace member', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon.stub().resolves([null])
        ctx.req.accepts = () => 'json'
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        ctx.res.statusCode.should.equal(403)
        ctx.ProjectUploadManager.createProjectFromZipArchive.called.should.equal(
          false
        )
      })

      it('removes the uploaded file when the caller is not a workspace member', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon.stub().resolves([null])
        ctx.req.accepts = () => 'json'
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('request validation', function () {
      beforeEach(function () {
        setReqValidationModeForTests('enforce')
      })

      it('rejects an unrecognized body field', function (ctx) {
        ctx.req.body.extraField = 'nope'
        expect(() =>
          ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        ).to.throw(InvalidRequestError)
        expect(ctx.fs.unlink).not.to.have.been.called
      })

      it('accepts relativePath set to the literal "null" string', async function (ctx) {
        ctx.req.body.relativePath = 'null'
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(null, ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: true,
            project_id: ctx.project_id,
          })
        )
      })

      it('accepts a nested relativePath', async function (ctx) {
        ctx.req.body.relativePath = 'folder/main.tex'
        ctx.ProjectUploadManager.createProjectFromZipArchive = sinon
          .stub()
          .yields(null, ctx.project)
        await ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: true,
            project_id: ctx.project_id,
          })
        )
      })

      it('rejects a relativePath that attempts path traversal', function (ctx) {
        ctx.req.body.relativePath = '../../etc/passwd'
        let error
        try {
          ctx.ProjectUploadController.uploadProject(ctx.req, ctx.res)
        } catch (err) {
          error = err
        }
        expect(
          sinon
            .match({
              name: 'InvalidRequestError',
              zodError: asZodError({
                code: 'custom',
                path: ['body', 'relativePath'],
                message: 'path traversal detected',
              }),
            })
            .test(error)
        ).to.be.true
        expect(ctx.fs.unlink).not.to.have.been.called
      })
    })
  })

  describe('uploadFile', function () {
    beforeEach(function (ctx) {
      ctx.project_id = '507f191e810c19729de860ea'
      ctx.folder_id = '507f191e810c19729de860eb'
      ctx.path = '/path/to/file/on/disk.png'
      ctx.fileName = 'filename.png'
      ctx.req.file = uploadedFile(ctx.path)
      ctx.req.body = {
        name: ctx.fileName,
      }
      ctx.req.session = {
        user: {
          _id: ctx.user_id,
        },
      }
      ctx.req.params = { Project_id: ctx.project_id }
      ctx.req.query = { folder_id: ctx.folder_id }
      ctx.fs.unlink = sinon.stub()
      ctx.fsPromises.unlink = sinon.stub().resolves()
    })

    describe('successfully', function () {
      beforeEach(async function (ctx) {
        ctx.entity = {
          _id: '1234',
          type: 'file',
        }
        ctx.FileSystemImportManager.addEntity = sinon
          .stub()
          .callsArgWith(6, null, ctx.entity)
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('should insert the file', function (ctx) {
        return ctx.FileSystemImportManager.addEntity
          .calledWith(
            ctx.user_id,
            ctx.project_id,
            ctx.folder_id,
            ctx.fileName,
            ctx.path
          )
          .should.equal(true)
      })

      it('should return a successful response to the FileUploader client', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: true,
            entity_id: ctx.entity._id,
            entity_type: 'file',
          })
        )
      })

      it('should time the request', function (ctx) {
        ctx.metrics.Timer.prototype.done.called.should.equal(true)
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('request validation', function () {
      beforeEach(function () {
        setReqValidationModeForTests('log')
      })

      it('does not validate the unused Multer originalname', async function (ctx) {
        ctx.req.file.originalname = 'Icon\r\n'
        ctx.entity = {
          _id: '1234',
          type: 'file',
        }
        ctx.FileSystemImportManager.addEntity = sinon
          .stub()
          .callsArgWith(6, null, ctx.entity)

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(ctx.res.statusCode).to.equal(200)
        expect(ctx.FileSystemImportManager.addEntity).to.have.been.calledOnce
      })

      it('rejects a traversal relativePath even in log mode', async function (ctx) {
        ctx.req.body.relativePath = '../../etc/passwd'

        await expect(
          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        ).to.be.rejectedWith(InvalidRequestError)
        expect(ctx.ProjectGetter.promises.getProject).not.to.have.been.called
      })
    })

    it('should apply no change with an upload to a file tree not in history', async function (ctx) {
      ctx.req.body = { change: JSON.stringify({ change: { operations: [] } }) }
      ctx.req.file = undefined
      ctx.req.files = []
      ctx.historyClient.putBlobFromFile = sinon.stub()
      ctx.project.overleaf = { history: { otMigrationStage: 0 } }

      await ctx.ProjectUploadController.uploadChange(ctx.req, ctx.res)

      expect(ctx.res.statusCode).to.equal(409)
      expect(JSON.parse(ctx.res.body)).to.deep.equal({
        error: 'invalid_upload_request',
      })
      expect(ctx.EditorChange.applyEditorChange).not.to.have.been.called
      expect(ctx.historyClient.putBlobFromFile).not.to.have.been.called
    })

    describe('with folder structure', function () {
      beforeEach(async function (ctx) {
        await new Promise(resolve => {
          ctx.entity = {
            _id: '1234',
            type: 'file',
          }
          ctx.FileSystemImportManager.addEntity = sinon
            .stub()
            .callsArgWith(6, null, ctx.entity)
          ctx.ProjectLocator.promises.findElement = sinon.stub().resolves({
            path: { fileSystem: '/test' },
          })
          ctx.EditorController.promises.mkdirp = sinon.stub().resolves({
            lastFolder: { _id: 'folder-id' },
          })
          ctx.req.body.relativePath = 'foo/bar/' + ctx.fileName
          ctx.res.json = data => {
            expect(data.success).to.be.true
            resolve()
          }
          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        })
      })

      it('should insert the file', function (ctx) {
        ctx.ProjectLocator.promises.findElement.should.be.calledOnceWithExactly(
          {
            project_id: ctx.project_id,
            element_id: ctx.folder_id,
            type: 'folder',
          }
        )

        ctx.EditorController.promises.mkdirp.should.be.calledWith(
          ctx.project_id,
          '/test/foo/bar',
          ctx.user_id
        )

        ctx.FileSystemImportManager.addEntity.should.be.calledOnceWith(
          ctx.user_id,
          ctx.project_id,
          'folder-id',
          ctx.fileName,
          ctx.path
        )
      })
    })

    describe('when looking up the folder structure fails', function () {
      beforeEach(async function (ctx) {
        await new Promise(resolve => {
          ctx.error = new Error('woops')
          ctx.ProjectLocator.promises.findElement = sinon
            .stub()
            .rejects(ctx.error)
          ctx.req.body.relativePath = 'foo/bar/' + ctx.fileName

          ctx.next = error => {
            ctx.nextError = error
            resolve()
          }

          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res, ctx.next)
        })
      })

      it('should unlink the file', function (ctx) {
        ctx.fsPromises.unlink.should.have.been.calledWith(ctx.path)
      })

      it('should call next with the error', function (ctx) {
        expect(ctx.nextError).to.equal(ctx.error)
      })
    })

    describe('when FileSystemImportManager.addEntity returns a generic error', function () {
      beforeEach(async function (ctx) {
        ctx.FileSystemImportManager.addEntity = sinon
          .stub()
          .callsArgWith(6, new Error('Sorry something went wrong'))
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('should return an unsuccessful response to the FileUploader client', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: false,
          })
        )
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('when FileSystemImportManager.addEntity returns a too many files error', function () {
      beforeEach(async function (ctx) {
        ctx.FileSystemImportManager.addEntity = sinon
          .stub()
          .callsArgWith(6, new TooManyFilesError('project_has_too_many_files'))
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('should return an unsuccessful response to the FileUploader client', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: false,
            error: 'project_has_too_many_files',
          })
        )
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fs.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('with an invalid filename', function () {
      beforeEach(async function (ctx) {
        ctx.req.body.name = ''
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('should return a non success response', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: false,
            error: 'invalid_filename',
          })
        )
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fsPromises.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('with a filename that is too long', function () {
      beforeEach(async function (ctx) {
        ctx.req.body.name = 'a'.repeat(151)
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('should return a non success response', function (ctx) {
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({
            success: false,
            error: 'invalid_filename',
          })
        )
      })

      it('should remove the uploaded file', function (ctx) {
        ctx.fsPromises.unlink.calledWith(ctx.path).should.equal(true)
      })
    })

    describe('with a filename containing path segments', function () {
      beforeEach(async function (ctx) {
        ctx.req.body.name = '../../what%2e/ever'
        ctx.FileSystemImportManager.addEntity = sinon.stub()
        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
      })

      it('returns the friendly invalid filename response', function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({ success: false, error: 'invalid_filename' })
        )
      })

      it('does not attempt to save the uploaded file', function (ctx) {
        expect(ctx.FileSystemImportManager.addEntity).not.to.have.been.called
        expect(ctx.ProjectGetter.promises.getProject).not.to.have.been.called
      })

      it('removes the uploaded temp file', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.path)
      })
    })

    describe('into a project whose file tree lives in history', function () {
      beforeEach(function (ctx) {
        ctx.historyId = '1234567890'
        ctx.project.overleaf = {
          history: { id: ctx.historyId, otMigrationStage: 11 },
        }
        ctx.req.query = { path: 'chapters', base_version: '7' }
        ctx.FileSystemImportManager.promises = {
          addFileToHistory: sinon
            .stub()
            .resolves({ pathname: 'chapters/filename.png' }),
        }
      })

      describe('successfully', function () {
        beforeEach(async function (ctx) {
          await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        })

        it('should write the file at the pathname below the folder', function (ctx) {
          expect(
            ctx.FileSystemImportManager.promises.addFileToHistory
          ).to.have.been.calledWith(ctx.path, {
            userId: ctx.user_id,
            projectId: ctx.project_id,
            historyId: ctx.historyId,
            pathname: 'chapters/filename.png',
            baseVersion: 7,
            trackChanges: false,
          })
        })

        it('should answer with the pathname it was written to', function (ctx) {
          expect(ctx.res.body).to.deep.equal(
            JSON.stringify({ success: true, path: 'chapters/filename.png' })
          )
        })

        it('should flush the project to TPDS', function (ctx) {
          expect(
            ctx.TpdsProjectFlusher.promises.flushProjectToTpds
          ).to.have.been.calledWith(ctx.project_id)
        })

        it('should time the request', function (ctx) {
          ctx.metrics.Timer.prototype.done.called.should.equal(true)
        })

        it('should remove the uploaded file', function (ctx) {
          ctx.fsPromises.unlink.calledWith(ctx.path).should.equal(true)
        })
      })

      it('should keep the folder structure of an uploaded folder', async function (ctx) {
        ctx.req.body.relativePath = 'foo/bar/' + ctx.fileName

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(
          ctx.FileSystemImportManager.promises.addFileToHistory.firstCall
            .args[1]
        ).to.include({ pathname: 'chapters/foo/bar/filename.png' })
        // There is no folder to create: the pathname prefix is the folder.
        expect(ctx.EditorController.promises.mkdirp).to.be.undefined
      })

      it('should upload into the root of the project', async function (ctx) {
        ctx.req.query.path = ''

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(
          ctx.FileSystemImportManager.promises.addFileToHistory.firstCall
            .args[1]
        ).to.include({ pathname: 'filename.png' })
      })

      it('should record the change as tracked changes where they are on', async function (ctx) {
        ctx.ProjectHelper.isTrackChangesEnabledForUser.returns(true)

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(
          ctx.FileSystemImportManager.promises.addFileToHistory.firstCall
            .args[1]
        ).to.include({ trackChanges: true })
      })

      it('should report a pathname history would not accept', async function (ctx) {
        // The folder prefix is the schema's to check; the joined pathname is
        // the import manager's.
        ctx.FileSystemImportManager.promises.addFileToHistory.rejects(
          new InvalidNameError('Invalid path: chapters/filename.png')
        )

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(
          ctx.FileSystemImportManager.promises.addFileToHistory.firstCall
            .args[1]
        ).to.include({ pathname: 'chapters/filename.png' })
        expect(ctx.res.statusCode).to.equal(422)
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({ success: false, error: 'invalid_filename' })
        )
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.path)
      })

      it('should refuse a request that names no version', async function (ctx) {
        delete ctx.req.query.base_version

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(ctx.res.statusCode).to.equal(409)
        expect(ctx.res.body).to.deep.equal(
          JSON.stringify({ success: false, error: 'invalid_upload_request' })
        )
        expect(ctx.FileSystemImportManager.promises.addFileToHistory).to.not
          .have.been.called
      })

      it('should report a write history refused', async function (ctx) {
        ctx.FileSystemImportManager.promises.addFileToHistory.rejects(
          new Error('too many attempts setting content in history')
        )

        await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

        expect(ctx.res.statusCode).to.equal(422)
        expect(ctx.res.body).to.deep.equal(JSON.stringify({ success: false }))
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.path)
      })
    })

    it('should refuse a pathname for a project whose file tree is in mongo', async function (ctx) {
      ctx.req.query = { path: 'chapters', base_version: '7' }
      ctx.project.overleaf = { history: { id: '1', otMigrationStage: 0 } }

      await ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)

      expect(ctx.res.statusCode).to.equal(409)
      expect(ctx.res.body).to.deep.equal(
        JSON.stringify({ success: false, error: 'invalid_upload_request' })
      )
      expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.path)
    })

    describe('request validation', function () {
      beforeEach(function () {
        setReqValidationModeForTests('enforce')
      })

      it('rejects a malformed Project_id param', async function (ctx) {
        ctx.req.params.Project_id = 'not-an-object-id'
        await expect(
          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        ).to.be.rejectedWith(InvalidParamsError)
        expect(ctx.fsPromises.unlink).not.to.have.been.called
      })

      it('rejects a destination folder that walks out of the project', async function (ctx) {
        ctx.req.query = { path: '../outside', base_version: '7' }
        await expect(
          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        ).to.be.rejectedWith(InvalidRequestError)
      })

      it('rejects a base version that is not one', async function (ctx) {
        ctx.req.query = { path: 'chapters', base_version: 'latest' }
        await expect(
          ctx.ProjectUploadController.uploadFile(ctx.req, ctx.res)
        ).to.be.rejectedWith(InvalidRequestError)
      })
    })
  })

  describe('importDocument', function () {
    beforeEach(async function (ctx) {
      ctx.req.file = uploadedFile('/path/to/uploaded/file.docx')
      ctx.req.body = {
        name: 'file.docx',
      }
      ctx.req.query = { type: 'docx' }
      ctx.archivePath = '/path/to/archive.zip'
      ctx.fsPromises.unlink = sinon.stub().resolves()
    })

    describe('with a workspaceId', function () {
      beforeEach(function (ctx) {
        ctx.workspaceId = '507f191e810c19729de860ec'
        ctx.req.query = { type: 'docx', workspaceId: ctx.workspaceId }
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon.stub().resolves(ctx.archivePath)
        ctx.ProjectUploadManager.promises.createProjectFromZipArchive = sinon
          .stub()
          .resolves({ _id: 'new-project-id' })
      })

      it('validates the workspace via the getWorkspaceForUser hook', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon
          .stub()
          .resolves([{ _id: ctx.workspaceId }])
        await ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        ctx.Modules.promises.hooks.fire
          .calledWith('getWorkspaceForUser', ctx.user_id, ctx.workspaceId)
          .should.equal(true)
      })

      it('creates the project with workspace_ref set to the resolved workspace', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon
          .stub()
          .resolves([{ _id: ctx.workspaceId }])
        await ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        expect(
          ctx.ProjectUploadManager.promises.createProjectFromZipArchive
        ).to.have.been.calledWith(ctx.user_id, 'file', ctx.archivePath, {
          workspace_ref: ctx.workspaceId,
          segmentation: { source: 'import-docx' },
        })
      })

      it('responds with 403 and does not create a project when the caller is not a workspace member', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon.stub().resolves([null])
        ctx.req.accepts = () => 'json'
        await ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        expect(ctx.res.statusCode).to.equal(403)
        expect(
          ctx.DocumentConversionManager.promises
            .convertDocumentToLaTeXZipArchive
        ).not.to.have.been.called
      })

      it('removes the uploaded file when the caller is not a workspace member', async function (ctx) {
        ctx.Modules.promises.hooks.fire = sinon.stub().resolves([null])
        ctx.req.accepts = () => 'json'
        await ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.req.file.path)
      })
    })

    describe('with conversionType=docx', async function () {
      describe('successfully', async function () {
        beforeEach(async function (ctx) {
          ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
            sinon.stub().resolves(ctx.archivePath)
          ctx.ProjectUploadManager.promises.createProjectFromZipArchive = sinon
            .stub()
            .resolves({
              _id: 'new-project-id',
            })

          await new Promise(resolve => {
            ctx.res.json = data => {
              expect(data.success).to.be.true
              expect(data.project_id).to.equal('new-project-id')
              resolve()
            }
            ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
          })
        })

        it('should call the DocumentConversionManager with file path and type', function (ctx) {
          expect(
            ctx.DocumentConversionManager.promises
              .convertDocumentToLaTeXZipArchive
          ).to.have.been.calledWith(ctx.req.file.path, ctx.user_id, 'docx')
        })

        it('should use the resulting archive to create a new project', function (ctx) {
          expect(
            ctx.ProjectUploadManager.promises.createProjectFromZipArchive
          ).to.have.been.calledWith(ctx.user_id, 'file', ctx.archivePath, {
            segmentation: { source: 'import-docx' },
          })
        })

        it('should set the compiler to lualatex', function (ctx) {
          expect(
            ctx.ProjectOptionsHandler.promises.setCompiler
          ).to.have.been.calledWith('new-project-id', 'lualatex')
        })

        it('should unlink the archive after creating the project', function (ctx) {
          expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.archivePath)
        })

        it('should unlink the uploaded file', function (ctx) {
          expect(ctx.fsPromises.unlink).to.have.been.calledWith(
            ctx.req.file.path
          )
        })

        it('should record a successful convert-format analytics event', function (ctx) {
          sinon.assert.calledWith(
            ctx.AnalyticsManager.recordEventForSession,
            ctx.req.session,
            'convert-format',
            {
              sourceFormat: 'docx',
              targetFormat: 'latex',
              status: 'success',
              operation: 'import',
            }
          )
        })
      })
    })

    describe('with conversionType=markdown', async function () {
      beforeEach(async function (ctx) {
        ctx.req.file = uploadedFile('/path/to/uploaded/file.md')
        ctx.req.body = {
          name: 'file.md',
        }
        ctx.req.query = { type: 'markdown' }
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon.stub().resolves(ctx.archivePath)
        ctx.ProjectUploadManager.promises.createProjectFromZipArchive = sinon
          .stub()
          .resolves({
            _id: 'new-project-id',
          })

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data.success).to.be.true
            expect(data.project_id).to.equal('new-project-id')
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should call the DocumentConversionManager with file path and markdown type', function (ctx) {
        expect(
          ctx.DocumentConversionManager.promises
            .convertDocumentToLaTeXZipArchive
        ).to.have.been.calledWith(ctx.req.file.path, ctx.user_id, 'markdown')
      })

      it('should use the resulting archive to create a new project', function (ctx) {
        expect(
          ctx.ProjectUploadManager.promises.createProjectFromZipArchive
        ).to.have.been.calledWith(ctx.user_id, 'file', ctx.archivePath)
      })

      it('should set the compiler to lualatex', function (ctx) {
        expect(
          ctx.ProjectOptionsHandler.promises.setCompiler
        ).to.have.been.calledWith('new-project-id', 'lualatex')
      })

      it('should create the project at the OT migration stage the request asks for', async function (ctx) {
        ctx.otMigrationStageForNewProject.resolves(HISTORY_FILE_TREE_STAGE)
        await ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        expect(
          ctx.ProjectUploadManager.promises.createProjectFromZipArchive
        ).to.have.been.calledWith(
          ctx.user_id,
          'file',
          ctx.archivePath,
          { segmentation: { source: 'import-markdown' } },
          { otMigrationStage: HISTORY_FILE_TREE_STAGE }
        )
      })

      it('should unlink the archive after creating the project', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.archivePath)
      })

      it('should unlink the uploaded file', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.req.file.path)
      })

      it('should record a successful convert-format analytics event', function (ctx) {
        sinon.assert.calledWith(
          ctx.AnalyticsManager.recordEventForSession,
          ctx.req.session,
          'convert-format',
          {
            sourceFormat: 'markdown',
            targetFormat: 'latex',
            status: 'success',
            operation: 'import',
          }
        )
      })
    })

    describe('with an invalid conversionType', async function () {
      beforeEach(async function (ctx) {
        ctx.req.query = { type: 'invalid' }

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data).to.deep.equal({
              success: false,
              error: 'invalid_import_type',
            })
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should return http 400', function (ctx) {
        expect(ctx.res.statusCode).to.equal(400)
      })

      it('should not call DocumentConversionManager', function (ctx) {
        expect(
          ctx.DocumentConversionManager.promises
            .convertDocumentToLaTeXZipArchive
        ).not.to.have.been.called
      })
    })

    describe('unsuccessfully', async function () {
      beforeEach(async function (ctx) {
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon.stub().rejects(new Error('Conversion failed'))

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data.success).to.be.false
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should call the DocumentConversionManager to convert the file', function (ctx) {
        expect(
          ctx.DocumentConversionManager.promises
            .convertDocumentToLaTeXZipArchive
        ).to.have.been.calledWith(ctx.req.file.path, ctx.user_id, 'docx')
      })

      it('should unlink the uploaded file', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.req.file.path)
      })

      it('should return http 500', function (ctx) {
        expect(ctx.res.statusCode).to.equal(500)
      })

      it('should record a failed convert-format analytics event', function (ctx) {
        sinon.assert.calledWith(
          ctx.AnalyticsManager.recordEventForSession,
          ctx.req.session,
          'convert-format',
          {
            sourceFormat: 'docx',
            targetFormat: 'latex',
            status: 'failure',
            operation: 'import',
          }
        )
      })
    })

    describe('when the conversion fails with a user-facing error', async function () {
      beforeEach(async function (ctx) {
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon
            .stub()
            .rejects(new DocumentConversionError('parse error at line 5'))

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data).to.deep.equal({
              success: false,
              error: 'parse error at line 5',
            })
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should return http 422', function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
      })

      it('should unlink the uploaded file', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.req.file.path)
      })
    })

    describe('when the conversion fails without a specific message', async function () {
      beforeEach(async function (ctx) {
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon.stub().rejects(new DocumentConversionError())

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data.success).to.equal(false)
            expect(data.error).to.equal('upload_failed')
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should return http 422', function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
      })
    })

    describe('when the converted archive is too large', async function () {
      beforeEach(async function (ctx) {
        ctx.DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive =
          sinon.stub().rejects(new FileTooLargeError('file too large'))

        await new Promise(resolve => {
          ctx.res.json = data => {
            expect(data).to.deep.equal({
              success: false,
              error: 'file_too_large',
            })
            resolve()
          }
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        })
      })

      it('should return http 422', function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
      })

      it('should unlink the uploaded file', function (ctx) {
        expect(ctx.fsPromises.unlink).to.have.been.calledWith(ctx.req.file.path)
      })
    })

    describe('request validation', function () {
      beforeEach(function () {
        setReqValidationModeForTests('enforce')
      })

      it('rejects an unrecognized body field', async function (ctx) {
        ctx.req.body.extraField = 'nope'
        await expect(
          ctx.ProjectUploadController.importDocument(ctx.req, ctx.res)
        ).to.be.rejectedWith(InvalidRequestError)
        expect(
          ctx.DocumentConversionManager.promises
            .convertDocumentToLaTeXZipArchive
        ).not.to.have.been.called
      })
    })
  })

  describe('multerMiddleware', function () {
    beforeEach(async function (ctx) {
      vi.resetModules()

      ctx.uploadSingleMiddleware = sinon.stub()

      class MulterError extends Error {
        constructor(code) {
          super(code)
          this.code = code
        }
      }
      ctx.MulterError = MulterError

      vi.doMock(
        '../../../../app/src/Features/History/HistoryV1Client.mjs',

        () => ({ default: {} })
      )

      vi.doMock(
        '../../../../app/src/Features/History/EditorChange.mjs',

        () => ({ applyEditorChange: sinon.stub(), editorChangeSchema: z.any() })
      )

      vi.doMock('../../../../app/src/infrastructure/Multer.mjs', () => ({
        multer: { MulterError },
        multerUploadHandler: sinon.stub().returns({
          single: sinon.stub().returns(ctx.uploadSingleMiddleware),
        }),
      }))
      vi.doMock('@overleaf/settings', () => ({ default: { path: {} } }))
      vi.doMock('@overleaf/metrics', () => ({ default: ctx.metrics }))
      vi.doMock(
        '../../../../app/src/Features/Authentication/SessionManager',
        () => ({ default: ctx.SessionManager })
      )
      vi.doMock(
        '../../../../app/src/Features/Uploads/ProjectUploadManager',
        () => ({ default: (ctx.ProjectUploadManager = { promises: {} }) })
      )
      vi.doMock(
        '../../../../app/src/Features/Uploads/FileSystemImportManager',
        () => ({ default: (ctx.FileSystemImportManager = {}) })
      )
      vi.doMock(
        '../../../../app/src/Features/Uploads/ArchiveErrors',
        () => ArchiveErrors
      )
      vi.doMock('../../../../app/src/Features/Project/ProjectLocator', () => ({
        default: ctx.ProjectLocator,
      }))
      vi.doMock('../../../../app/src/Features/Editor/EditorController', () => ({
        default: ctx.EditorController,
      }))
      vi.doMock(
        '../../../../app/src/Features/Project/ProjectOptionsHandler',
        () => ({ default: ctx.ProjectOptionsHandler })
      )
      vi.doMock(
        '../../../../app/src/Features/Uploads/DocumentConversionManager.mjs',
        () => ({ default: ctx.DocumentConversionManager })
      )
      vi.doMock('node:fs', () => ({ default: (ctx.fs = {}) }))
      vi.doMock('node:fs/promises', () => ({
        default: (ctx.fsPromises = {}),
      }))

      ctx.otMigrationStageForNewProject = sinon.stub().resolves(undefined)
      vi.doMock(
        '../../../../app/src/Features/History/HistoryOTCreation.mjs',
        () => ({
          otMigrationStageForNewProject: ctx.otMigrationStageForNewProject,
        })
      )

      ctx.ProjectUploadController = (await import(modulePath)).default
    })

    describe('when the request is aborted', function () {
      describe('without a file on disk', function () {
        beforeEach(function (ctx) {
          ctx.req.destroyed = true
          ctx.uploadSingleMiddleware.callsFake((req, res, cb) => {
            cb(new Error('Request aborted'))
          })
          ctx.next = sinon.stub()
          ctx.fs.unlink = sinon.stub()
          ctx.ProjectUploadController.multerMiddleware(
            ctx.req,
            ctx.res,
            ctx.next
          )
        })

        it('should not call next with the error', function (ctx) {
          expect(ctx.next).not.to.have.been.called
        })

        it('should not attempt to unlink when no file exists', function (ctx) {
          expect(ctx.fs.unlink).not.to.have.been.called
        })
      })

      describe('with a file already written to disk', function () {
        beforeEach(function (ctx) {
          const filePath = '/tmp/uploaded-file'
          ctx.req.destroyed = true
          ctx.req.file = { path: filePath }
          ctx.uploadSingleMiddleware.callsFake((req, res, cb) => {
            cb(new Error('Request aborted'))
          })
          ctx.next = sinon.stub()
          ctx.fs.unlink = sinon.stub()
          ctx.ProjectUploadController.multerMiddleware(
            ctx.req,
            ctx.res,
            ctx.next
          )
        })

        it('should not call next with the error', function (ctx) {
          expect(ctx.next).not.to.have.been.called
        })

        it('should unlink the uploaded file to prevent disk space leak', function (ctx) {
          expect(ctx.fs.unlink).to.have.been.calledWith(ctx.req.file.path)
        })
      })
    })

    describe('when a generic multer error occurs', function () {
      beforeEach(function (ctx) {
        ctx.error = new Error('some other error')
        ctx.uploadSingleMiddleware.callsFake((req, res, cb) => {
          cb(ctx.error)
        })
        ctx.next = sinon.stub()
        ctx.ProjectUploadController.multerMiddleware(ctx.req, ctx.res, ctx.next)
      })

      it('should call next with the error', function (ctx) {
        expect(ctx.next).to.have.been.calledWith(ctx.error)
      })
    })

    describe('when the file is too large', function () {
      beforeEach(function (ctx) {
        ctx.uploadSingleMiddleware.callsFake((req, res, cb) => {
          cb(new ctx.MulterError('LIMIT_FILE_SIZE'))
        })
        ctx.next = sinon.stub()
        ctx.ProjectUploadController.multerMiddleware(ctx.req, ctx.res, ctx.next)
      })

      it('should return a 422 response', function (ctx) {
        expect(ctx.res.statusCode).to.equal(422)
      })

      it('should not call next', function (ctx) {
        expect(ctx.next).not.to.have.been.called
      })
    })

    describe('when the field array index limit is exceeded', function () {
      beforeEach(function (ctx) {
        ctx.uploadSingleMiddleware.callsFake((req, res, cb) => {
          cb(new ctx.MulterError('LIMIT_FIELD_ARRAY_INDEX'))
        })
        ctx.next = sinon.stub()
        ctx.ProjectUploadController.multerMiddleware(ctx.req, ctx.res, ctx.next)
      })

      it('should return a 400 response', function (ctx) {
        expect(ctx.res.statusCode).to.equal(400)
      })

      it('should not call next', function (ctx) {
        expect(ctx.next).not.to.have.been.called
      })
    })
  })
})
