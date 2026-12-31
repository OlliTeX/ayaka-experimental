import { beforeEach, describe, expect, it, vi } from 'vitest'
import sinon from 'sinon'

const MODULE_PATH = '../../../../app/src/Features/Uploads/UploadsRouter.mjs'

describe('UploadsRouter', function () {
  beforeEach(async function (ctx) {
    ctx.webRouter = { post: sinon.stub() }
    ctx.Settings = {
      enablePandocConversions: false,
      allowAnonymousReadAndWriteSharing: false,
    }
    ctx.AuthorizationMiddleware = {
      blockRestrictedUserFromProject: 'block-restricted-user',
      ensureUserCanWriteProjectContent: 'ensure-write-access',
    }
    ctx.AuthenticationController = {
      requireLogin: sinon.stub().returns('require-login'),
    }
    ctx.ProjectUploadController = {
      multerMiddleware: 'file-multer',
      uploadProject: 'upload-project',
      importDocument: 'import-document',
      uploadFile: 'upload-file',
      changeMulterMiddleware: 'change-multer',
      uploadChange: 'upload-change',
    }
    ctx.AsyncLocalStorage = { middleware: 'async-local-storage' }
    ctx.RateLimiterMiddleware = {
      rateLimit: sinon.stub().returns('file-rate-limit'),
    }
    ctx.multerErrorHandler = 'multer-error-handler'

    class RateLimiter {
      constructor(name, options) {
        this.name = name
        this.options = options
      }
    }

    vi.doMock('@overleaf/settings', () => ({ default: ctx.Settings }))
    vi.doMock(
      '../../../../app/src/Features/Authorization/AuthorizationMiddleware.mjs',
      () => ({ default: ctx.AuthorizationMiddleware })
    )
    vi.doMock(
      '../../../../app/src/Features/Authentication/AuthenticationController.mjs',
      () => ({ default: ctx.AuthenticationController })
    )
    vi.doMock(
      '../../../../app/src/Features/Uploads/ProjectUploadController.mjs',
      () => ({ default: ctx.ProjectUploadController })
    )
    vi.doMock(
      '../../../../app/src/infrastructure/AsyncLocalStorage.mjs',
      () => ({ default: ctx.AsyncLocalStorage })
    )
    vi.doMock(
      '../../../../app/src/infrastructure/RateLimiter.mjs',
      () => ({ RateLimiter })
    )
    vi.doMock(
      '../../../../app/src/Features/Security/RateLimiterMiddleware.mjs',
      () => ({ default: ctx.RateLimiterMiddleware })
    )
    vi.doMock(
      '../../../../app/src/infrastructure/Multer.mjs',
      () => ({ multerErrorHandler: ctx.multerErrorHandler })
    )
    vi.doMock(
      '../../../../app/src/infrastructure/Validation.mjs',
      () => ({ getRawReqInput: sinon.stub() })
    )

    ctx.router = (await import(MODULE_PATH)).default
    ctx.router.apply(ctx.webRouter)
  })

  it('registers the history-change blob upload endpoint with write authorization', function (ctx) {
    const call = ctx.webRouter.post
      .getCalls()
      .find(args => args.args[0] === '/project/:Project_id/changes/upload')

    expect(call).to.exist
    expect(call.args.slice(1)).to.deep.equal([
      'file-rate-limit',
      'async-local-storage',
      'block-restricted-user',
      'ensure-write-access',
      'change-multer',
      'upload-change',
      'multer-error-handler',
    ])
  })
})
