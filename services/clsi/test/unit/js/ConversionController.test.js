import sinon from 'sinon'
import { vi, describe, it, beforeEach, expect } from 'vitest'
import Path from 'node:path'
import { PassThrough } from 'node:stream'
import OError from '@overleaf/o-error'
import * as Errors from '../../../app/js/Errors.js'

const CONVERSION_TIMEOUT_MESSAGE =
  'The conversion timed out. Please try again. If it keeps failing, the project may be too large to convert.'

const MODULE_PATH = Path.join(
  import.meta.dirname,
  '../../../app/js/ConversionController'
)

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

describe('ConversionController', function () {
  beforeEach(async function (ctx) {
    ctx.zipPath = '/path/to/conversion/result/output.zip'
    ctx.zipStat = { size: 1234 }
    ctx.documentPath = '/compiles/output-uuid/output-uuid.docx'
    ctx.documentStat = { size: 5678 }
    ctx.Settings = {
      enablePandocConversions: true,
      enablePdfConversions: true,
      path: {
        compilesDir: '/compiles',
        outputDir: '/output',
        clsiCacheDir: '/cache',
      },
    }
    ctx.OutputCacheManager = {
      CACHE_SUBDIR: 'generated-files',
      promises: {
        generateBuildId: sinon.stub().resolves('00000000001-0000000000000001'),
        queueDirOperation: sinon.stub().callsFake((dir, fn) => fn()),
      },
    }
    ctx.parsedRequest = {
      rootResourcePath: 'main.tex',
      metricsOpts: { path: '', method: '', compile: 'initial' },
    }
    ctx.ConversionManager = {
      promises: {
        convertToLaTeXWithLock: sinon.stub().resolves(ctx.zipPath),
        convertLaTeXToDocumentInDirWithLock: sinon
          .stub()
          .resolves(ctx.documentPath),
      },
    }
    ctx.ResourceWriter = {
      promises: {
        syncResourcesToDisk: sinon.stub().resolves(),
      },
    }

    // HistoryResourceWriter is consumed via a namespace import, so the named
    // export lives at the top level (not under `.promises`).
    ctx.HistoryResourceWriter = {
      syncResourcesToDisk: sinon.stub().resolves(),
    }

    ctx.RequestParser = {
      promises: {
        parse: sinon.stub().resolves(ctx.parsedRequest),
      },
    }

    ctx.fs = {
      stat: sinon.stub().resolves(ctx.zipStat),
      unlink: sinon.stub().resolves(),
      rm: sinon.stub().resolves(),
      mkdir: sinon.stub().resolves(),
      copyFile: sinon.stub().resolves(),
    }

    ctx.readStream = new PassThrough()
    ctx.fsSync = {
      createReadStream: sinon.stub().returns(ctx.readStream),
    }
    ctx.pipeline = sinon.stub().resolves()

    vi.doMock('node:fs/promises', () => ({
      default: ctx.fs,
    }))

    vi.doMock('node:fs', () => ({
      default: ctx.fsSync,
    }))

    vi.doMock('node:stream/promises', () => ({
      pipeline: ctx.pipeline,
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: ctx.Settings,
    }))

    vi.doMock('../../../app/js/ConversionManager', () => ({
      default: ctx.ConversionManager,
    }))

    vi.doMock('../../../app/js/ResourceWriter', () => ({
      default: ctx.ResourceWriter,
    }))

    vi.doMock(
      '../../../app/js/HistoryResourceWriter',
      () => ctx.HistoryResourceWriter
    )

    vi.doMock('../../../app/js/RequestParser', () => ({
      default: ctx.RequestParser,
    }))

    vi.doMock('../../../app/js/OutputCacheManager', () => ({
      default: ctx.OutputCacheManager,
    }))

    vi.doMock('../../../app/js/Errors', () => Errors)
    ctx.CompileState = {
      ...(await vi.importActual('../../../app/js/CompileState.js')),
      recordUse: sinon.stub(),
      clearUse: sinon.stub(),
      addBuild: sinon.stub(),
    }
    vi.doMock('../../../app/js/CompileState', () => ctx.CompileState)

    ctx.res = new PassThrough()
    ctx.res.attachment = sinon.stub()
    ctx.res.setHeader = sinon.stub()
    ctx.res.json = sinon.stub()

    ctx.ConversionController = (await import(MODULE_PATH)).default
  })

  describe('convertDocumentToLaTeX', function () {
    describe('when conversions are disabled', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.enablePandocConversions = false
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.docx'),
          query: { type: 'docx' },
        }
        ctx.res.sendStatus = sinon.stub()

        await ctx.ConversionController.convertDocumentToLaTeX(ctx.req, ctx.res)
      })

      it('should remove the uploaded file', function (ctx) {
        sinon.assert.calledWith(ctx.fs.unlink, ctx.req.file.path)
      })

      it('should return 404', function (ctx) {
        sinon.assert.calledWith(ctx.res.sendStatus, 404)
      })

      it('should not call the conversion manager', function (ctx) {
        sinon.assert.notCalled(
          ctx.ConversionManager.promises.convertToLaTeXWithLock
        )
      })
    })

    describe('when conversionType is missing', function () {
      beforeEach(async function (ctx) {
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.docx'),
          query: {},
        }

        try {
          await ctx.ConversionController.convertDocumentToLaTeX(
            ctx.req,
            ctx.res
          )
        } catch (err) {
          ctx.error = err
        }
      })

      it('should remove the uploaded file', function (ctx) {
        sinon.assert.calledWith(ctx.fs.unlink, ctx.req.file.path)
      })

      it('should reject with a validation error', function (ctx) {
        expect(ctx.error).to.be.instanceOf(Error)
      })

      it('should not call the conversion manager', function (ctx) {
        sinon.assert.notCalled(
          ctx.ConversionManager.promises.convertToLaTeXWithLock
        )
      })
    })

    describe('when conversionType is unsupported', function () {
      beforeEach(async function (ctx) {
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.docx'),
          query: { type: 'invalid' },
        }

        try {
          await ctx.ConversionController.convertDocumentToLaTeX(
            ctx.req,
            ctx.res
          )
        } catch (err) {
          ctx.error = err
        }
      })

      it('should remove the uploaded file', function (ctx) {
        sinon.assert.calledWith(ctx.fs.unlink, ctx.req.file.path)
      })

      it('should reject with a validation error', function (ctx) {
        expect(ctx.error).to.be.instanceOf(Error)
      })

      it('should not call the conversion manager', function (ctx) {
        sinon.assert.notCalled(
          ctx.ConversionManager.promises.convertToLaTeXWithLock
        )
      })
    })

    describe('successfully', function () {
      beforeEach(async function (ctx) {
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.docx'),
          query: { type: 'docx' },
        }

        await ctx.ConversionController.convertDocumentToLaTeX(ctx.req, ctx.res)
      })

      it('should call the conversion manager with the uploaded file path and type', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertToLaTeXWithLock,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
          ),
          ctx.req.file.path,
          'docx'
        )
      })

      it('should track the conversion dir for the disk cleanup', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.recordUse,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          )
        )
      })

      it('should look up the generated zip file size', function (ctx) {
        sinon.assert.calledWith(ctx.fs.stat, ctx.zipPath)
      })

      it('should set the response headers for a zip file download', function (ctx) {
        sinon.assert.calledWith(
          ctx.res.setHeader,
          'Content-Length',
          ctx.zipStat.size
        )
        sinon.assert.calledWith(ctx.res.attachment, 'conversion.zip')
        sinon.assert.calledWith(
          ctx.res.setHeader,
          'X-Content-Type-Options',
          'nosniff'
        )
      })

      it('should stream the generated zip file to the response', function (ctx) {
        sinon.assert.calledWith(ctx.fsSync.createReadStream, ctx.zipPath)
        sinon.assert.calledWith(ctx.pipeline, ctx.readStream, ctx.res)
      })

      it('should clean up the generated zip file', function (ctx) {
        sinon.assert.calledWith(
          ctx.fs.rm,
          sinon.match(/^\/compiles\/[0-9a-f-]{36}$/)
        )
      })

      it('should forget the use of the conversion once its dir is gone', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.clearUse,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          )
        )
      })
    })

    describe('with conversionType=markdown', function () {
      beforeEach(async function (ctx) {
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.md'),
          query: { type: 'markdown' },
        }

        await ctx.ConversionController.convertDocumentToLaTeX(ctx.req, ctx.res)
      })

      it('should call the conversion manager with the uploaded file path and markdown type', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertToLaTeXWithLock,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
          ),
          ctx.req.file.path,
          'markdown'
        )
      })
    })

    describe('with web-supplied compileBackendClass/compileGroup query params', function () {
      beforeEach(async function (ctx) {
        ctx.req = {
          file: uploadedFile('/path/to/uploaded/file.md'),
          query: {
            type: 'markdown',
            compileBackendClass: 'premium',
            compileGroup: 'priority',
          },
        }

        await ctx.ConversionController.convertDocumentToLaTeX(ctx.req, ctx.res)
      })

      it('should not reject the request', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertToLaTeXWithLock,
          sinon.match.string,
          ctx.req.file.path,
          'markdown'
        )
      })
    })

    describe('unsuccessfully', function () {
      describe('on streaming error', function () {
        it('should propagate the error and still clean up', async function (ctx) {
          ctx.pipeline.rejects(new Error('mock stream error'))

          const res = new PassThrough()
          res.attachment = sinon.stub()
          res.setHeader = sinon.stub()

          const req = {
            file: uploadedFile('/path/to/uploaded/file.docx'),
            query: { type: 'docx' },
          }

          await expect(
            ctx.ConversionController.convertDocumentToLaTeX(req, res)
          ).to.be.rejectedWith('mock stream error')

          sinon.assert.calledWith(
            ctx.fs.rm,
            sinon.match(/^\/compiles\/[0-9a-f-]{36}$/)
          )
        })
      })

      describe('on a user-facing ConversionError', function () {
        beforeEach(async function (ctx) {
          ctx.jsonStub = sinon.stub()
          ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
          ctx.req = {
            file: uploadedFile('/path/to/uploaded/file.docx'),
            query: { type: 'docx' },
          }
          ctx.ConversionManager.promises.convertToLaTeXWithLock.rejects(
            new Errors.ConversionError('Non-zero exit code from pandoc', {
              type: 'docx',
              exitCode: 64,
              stderr: 'parse error at line 5',
            })
          )

          await ctx.ConversionController.convertDocumentToLaTeX(
            ctx.req,
            ctx.res
          )
        })

        it('should return 422 with the pandoc stderr in the response body', function (ctx) {
          sinon.assert.calledWith(ctx.res.status, 422)
          sinon.assert.calledWith(ctx.jsonStub, {
            error: 'parse error at line 5',
            exitCode: 64,
          })
        })

        it('should remove the uploaded file', function (ctx) {
          sinon.assert.calledWith(ctx.fs.unlink, ctx.req.file.path)
        })

        it('should forget the use of the conversion once its dir is gone', function (ctx) {
          sinon.assert.calledWith(
            ctx.CompileState.clearUse,
            sinon.match(
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
            )
          )
        })
      })

      describe('on a non-user-facing ConversionError', function () {
        beforeEach(async function (ctx) {
          ctx.jsonStub = sinon.stub()
          ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
          ctx.req = {
            file: uploadedFile('/path/to/uploaded/file.docx'),
            query: { type: 'docx' },
          }
          ctx.ConversionManager.promises.convertToLaTeXWithLock.rejects(
            new Errors.ConversionError('Non-zero exit code from pandoc', {
              type: 'docx',
              exitCode: 62,
              stderr: 'internal pandoc bug',
            })
          )

          await ctx.ConversionController.convertDocumentToLaTeX(
            ctx.req,
            ctx.res
          )
        })

        it('should return 422 without surfacing stderr', function (ctx) {
          sinon.assert.calledWith(ctx.res.status, 422)
          sinon.assert.calledWith(ctx.jsonStub, {})
        })

        it('should remove the uploaded file', function (ctx) {
          sinon.assert.calledWith(ctx.fs.unlink, ctx.req.file.path)
        })
      })

      describe('on a timeout wrapped by the conversion manager', function () {
        beforeEach(async function (ctx) {
          ctx.jsonStub = sinon.stub()
          ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
          ctx.req = {
            file: uploadedFile('/path/to/uploaded/file.docx'),
            query: { type: 'docx' },
          }
          ctx.ConversionManager.promises.convertToLaTeXWithLock.rejects(
            new OError('pandoc conversion failed').withCause(
              Object.assign(new Error('container timed out'), {
                timedout: true,
              })
            )
          )

          await ctx.ConversionController.convertDocumentToLaTeX(
            ctx.req,
            ctx.res
          )
        })

        it('should return 422 with a timeout message and code', function (ctx) {
          sinon.assert.calledWith(ctx.res.status, 422)
          sinon.assert.calledWith(ctx.jsonStub, {
            error: CONVERSION_TIMEOUT_MESSAGE,
            code: 'timeout',
          })
        })
      })

      describe('on an error that is not a timeout', function () {
        it('should propagate the error without responding', async function (ctx) {
          ctx.res.status = sinon.stub().returns({ json: sinon.stub() })
          const req = {
            file: uploadedFile('/path/to/uploaded/file.docx'),
            query: { type: 'docx' },
          }
          ctx.ConversionManager.promises.convertToLaTeXWithLock.rejects(
            new OError('pandoc conversion failed').withCause(
              new Error('something else')
            )
          )

          await expect(
            ctx.ConversionController.convertDocumentToLaTeX(req, ctx.res)
          ).to.be.rejectedWith('pandoc conversion failed')
          sinon.assert.notCalled(ctx.res.status)
        })
      })
    })
  })

  describe('convertProjectToDocument', function () {
    beforeEach(function (ctx) {
      ctx.req = {
        body: { compile: {} },
        params: {
          project_id: 'test-project-id',
          user_id: '0123456789abcdef01234567',
        },
        query: { type: 'docx' },
      }
      ctx.fs.stat.resolves(ctx.documentStat)
    })

    describe('when conversions are disabled', function () {
      beforeEach(async function (ctx) {
        ctx.Settings.enablePandocConversions = false
        ctx.res.sendStatus = sinon.stub()

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should return 404', function (ctx) {
        sinon.assert.calledWith(ctx.res.sendStatus, 404)
      })

      it('should not sync resources or call the conversion manager', function (ctx) {
        sinon.assert.notCalled(ctx.ResourceWriter.promises.syncResourcesToDisk)
        sinon.assert.notCalled(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock
        )
      })
    })

    describe('when an unsupported type is requested', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = { type: 'unsupported' }
        ctx.next = sinon.stub()

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should call next with a validation error', function (ctx) {
        sinon.assert.calledOnce(ctx.next)
        expect(ctx.next.firstCall.args[0]).to.be.instanceOf(Error)
      })

      it('should not sync resources or call the conversion manager', function (ctx) {
        sinon.assert.notCalled(ctx.ResourceWriter.promises.syncResourcesToDisk)
        sinon.assert.notCalled(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock
        )
      })
    })

    const uuidDirPattern =
      /^\/compiles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

    describe('when compiling from history', function () {
      beforeEach(async function (ctx) {
        ctx.parsedRequest.isCompileFromHistory = true
        // Even if the request asked for png2pdf, conversions must disable it.
        ctx.parsedRequest.png2pdf = true

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should sync resources via the history writer with png2pdf disabled', function (ctx) {
        sinon.assert.calledWith(
          ctx.HistoryResourceWriter.syncResourcesToDisk,
          'test-project-id',
          '0123456789abcdef01234567',
          sinon.match({ png2pdf: false }),
          sinon.match(uuidDirPattern),
          sinon.match.object, // timings
          sinon.match.object // stats
        )
        sinon.assert.notCalled(ctx.ResourceWriter.promises.syncResourcesToDisk)
      })
    })

    describe('successfully (default streaming response)', function () {
      beforeEach(async function (ctx) {
        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should record a use of the project cache for the disk cleanup', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.recordUse,
          'test-project-id-0123456789abcdef01234567'
        )
      })

      it('should track the conversion dir for the disk cleanup', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.recordUse,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          )
        )
      })

      it('should sync resources to a unique conversion directory', function (ctx) {
        sinon.assert.calledWith(
          ctx.ResourceWriter.promises.syncResourcesToDisk,
          sinon.match({ rootResourcePath: 'main.tex' }),
          sinon.match(uuidDirPattern)
        )
      })

      it('should sync with the metric labels of a compile, as a conversion', function (ctx) {
        sinon.assert.calledWith(
          ctx.ResourceWriter.promises.syncResourcesToDisk,
          sinon.match({
            metricsOpts: {
              path: 'project-to-document',
              method: 'docx',
              compile: 'initial',
            },
          })
        )
      })

      it('should call convertLaTeXToDocumentInDirWithLock with docx type', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          sinon.match(uuidDirPattern),
          'main.tex',
          'docx'
        )
      })

      it('should set the Content-Length header from the document stat', function (ctx) {
        sinon.assert.calledWith(
          ctx.res.setHeader,
          'Content-Length',
          ctx.documentStat.size
        )
      })

      it('should set the attachment filename', function (ctx) {
        sinon.assert.calledWith(ctx.res.attachment, 'output.docx')
      })

      it('should set X-Content-Type-Options header', function (ctx) {
        sinon.assert.calledWith(
          ctx.res.setHeader,
          'X-Content-Type-Options',
          'nosniff'
        )
      })

      it('should stream the document to the response', function (ctx) {
        sinon.assert.calledWith(ctx.fsSync.createReadStream, ctx.documentPath)
        sinon.assert.calledWith(ctx.pipeline, ctx.readStream, ctx.res)
      })

      it('should not move the document', function (ctx) {
        sinon.assert.notCalled(ctx.fs.copyFile)
      })

      it('should clean up the conversion directory', function (ctx) {
        sinon.assert.calledWith(ctx.fs.rm, sinon.match(uuidDirPattern), {
          recursive: true,
          force: true,
        })
      })

      it('should forget the use of the conversion once its dirs are gone', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.clearUse,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          )
        )
      })
    })

    describe('when the cleanup fails', function () {
      beforeEach(async function (ctx) {
        ctx.fs.rm.rejects(new Error('disk on fire'))
        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should keep the use of the conversion for the disk cleanup', function (ctx) {
        sinon.assert.notCalled(ctx.CompileState.clearUse)
      })
    })

    describe('successfully (responseFormat=json)', function () {
      beforeEach(async function (ctx) {
        ctx.req.query.responseFormat = 'json'
        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should move the document into the conversion output build dir', function (ctx) {
        const outputBuildDirPattern =
          /^\/output\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/generated-files\/[0-9a-f]+-[0-9a-f]+$/
        sinon.assert.calledWith(
          ctx.fs.mkdir,
          sinon.match(outputBuildDirPattern),
          { recursive: true }
        )
        sinon.assert.calledWith(
          ctx.fs.copyFile,
          ctx.documentPath,
          sinon.match(filePath => {
            return (
              filePath.startsWith('/output/') &&
              filePath.endsWith('/output.docx')
            )
          })
        )
      })

      it('should write the output build in turn with the other operations on the output dir', function (ctx) {
        const { queueDirOperation } = ctx.OutputCacheManager.promises
        sinon.assert.calledWith(
          queueDirOperation,
          sinon.match(
            /^\/output\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          )
        )
        sinon.assert.callOrder(
          queueDirOperation,
          ctx.CompileState.addBuild,
          ctx.fs.copyFile
        )
      })

      it('should record the output build of the conversion', function (ctx) {
        sinon.assert.calledWith(
          ctx.CompileState.addBuild,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          sinon.match(/^[0-9a-f]+-[0-9a-f]+$/)
        )
      })

      it('should respond with the conversion id, build id, and file name', function (ctx) {
        sinon.assert.calledWith(
          ctx.res.json,
          sinon.match({
            conversionId: sinon.match(
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
            ),
            buildId: sinon.match(/^[0-9a-f]+-[0-9a-f]+$/),
            file: 'output.docx',
          })
        )
      })

      it('should not stream the document', function (ctx) {
        sinon.assert.notCalled(ctx.fsSync.createReadStream)
        sinon.assert.notCalled(ctx.pipeline)
      })

      it('should clean up the working conversion directory', function (ctx) {
        sinon.assert.calledWith(ctx.fs.rm, sinon.match(uuidDirPattern), {
          recursive: true,
          force: true,
        })
      })
    })

    describe('with conversionType=markdown', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = { type: 'markdown' }
        ctx.fs.stat.resolves(ctx.documentStat)

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should call convertLaTeXToDocumentInDirWithLock with type=markdown', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          sinon.match(
            /^\/compiles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          'main.tex',
          'markdown'
        )
      })

      it('should set the attachment filename with .zip extension', function (ctx) {
        sinon.assert.calledWith(ctx.res.attachment, 'output.zip')
      })
    })

    describe('with web-supplied compileBackendClass/compileGroup query params', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = {
          type: 'docx',
          compileBackendClass: 'premium',
          compileGroup: 'priority',
        }

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should not reject the request', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock,
          sinon.match.string,
          sinon.match.string,
          'main.tex',
          'docx'
        )
      })
    })

    describe('with conversionType=html', function () {
      beforeEach(async function (ctx) {
        ctx.req.query = { type: 'html' }
        ctx.fs.stat.resolves(ctx.documentStat)

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          sinon.stub()
        )
      })

      it('should call convertLaTeXToDocumentInDirWithLock with type=html', function (ctx) {
        sinon.assert.calledWith(
          ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock,
          sinon.match(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          sinon.match(
            /^\/compiles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
          ),
          'main.tex',
          'html'
        )
      })

      it('should set the attachment filename with .zip extension', function (ctx) {
        sinon.assert.calledWith(ctx.res.attachment, 'output.zip')
      })
    })

    describe('when conversion fails', function () {
      beforeEach(async function (ctx) {
        ctx.next = sinon.stub()
        ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock.rejects(
          new Error('mock conversion error')
        )

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should pass the error to next', function (ctx) {
        sinon.assert.calledOnce(ctx.next)
        expect(ctx.next.firstCall.args[0]).to.be.instanceOf(Error)
      })

      it('should still clean up the conversion directory', function (ctx) {
        sinon.assert.calledWith(ctx.fs.rm, sinon.match(uuidDirPattern), {
          recursive: true,
          force: true,
        })
      })
    })

    describe('when conversion fails with a user-facing ConversionError', function () {
      beforeEach(async function (ctx) {
        ctx.next = sinon.stub()
        ctx.jsonStub = sinon.stub()
        ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
        ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock.rejects(
          new Errors.ConversionError(
            'pandoc latex-to-document conversion failed',
            {
              type: 'docx',
              exitCode: 64,
              stderr: 'parse error at line 5',
            }
          )
        )

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should return 422 with the pandoc stderr in the response body', function (ctx) {
        sinon.assert.calledWith(ctx.res.status, 422)
        sinon.assert.calledWith(ctx.jsonStub, {
          error: 'parse error at line 5',
          exitCode: 64,
        })
      })

      it('should not call next', function (ctx) {
        sinon.assert.notCalled(ctx.next)
      })

      it('should still clean up the conversion directory', function (ctx) {
        sinon.assert.calledWith(ctx.fs.rm, sinon.match(uuidDirPattern), {
          recursive: true,
          force: true,
        })
      })
    })

    describe('when conversion fails with a non-user-facing ConversionError', function () {
      beforeEach(async function (ctx) {
        ctx.next = sinon.stub()
        ctx.jsonStub = sinon.stub()
        ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
        ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock.rejects(
          new Errors.ConversionError(
            'pandoc latex-to-document conversion failed',
            {
              type: 'docx',
              exitCode: 62,
              stderr: 'internal pandoc bug',
            }
          )
        )

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should return 422 without surfacing stderr', function (ctx) {
        sinon.assert.calledWith(ctx.res.status, 422)
        sinon.assert.calledWith(ctx.jsonStub, {})
      })

      it('should not call next', function (ctx) {
        sinon.assert.notCalled(ctx.next)
      })

      it('should still clean up the conversion directory', function (ctx) {
        sinon.assert.calledWith(ctx.fs.rm, sinon.match(uuidDirPattern), {
          recursive: true,
          force: true,
        })
      })
    })

    describe('when the conversion times out', function () {
      beforeEach(async function (ctx) {
        ctx.next = sinon.stub()
        ctx.jsonStub = sinon.stub()
        ctx.res.status = sinon.stub().returns({ json: ctx.jsonStub })
        ctx.ConversionManager.promises.convertLaTeXToDocumentInDirWithLock.rejects(
          Object.assign(new Error('container timed out'), { timedout: true })
        )

        await ctx.ConversionController.convertProjectToDocument(
          ctx.req,
          ctx.res,
          ctx.next
        )
      })

      it('should return 422 with a timeout message and code', function (ctx) {
        sinon.assert.calledWith(ctx.res.status, 422)
        sinon.assert.calledWith(ctx.jsonStub, {
          error: CONVERSION_TIMEOUT_MESSAGE,
          code: 'timeout',
        })
      })

      it('should not call next', function (ctx) {
        sinon.assert.notCalled(ctx.next)
      })
    })
  })
})
