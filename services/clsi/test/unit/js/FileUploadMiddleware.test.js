import { beforeEach, describe, expect, it, vi } from 'vitest'

const modulePath = '../../../app/js/FileUploadMiddleware.js'

describe('FileUploadMiddleware', function () {
  let FileUploadMiddleware
  let mockLogger
  let mockMulter
  let mockSettings
  let mockUpload

  beforeEach(async function () {
    vi.resetModules()

    mockUpload = {
      single: vi.fn().mockReturnValue((req, res, cb) => cb()),
    }
    mockMulter = vi.fn().mockReturnValue(mockUpload)
    mockMulter.MulterError = class MulterError extends Error {
      constructor(code) {
        super(code)
        this.code = code
      }
    }

    mockSettings = {
      maxUploadSize: 123,
      path: {
        uploadFolder: '/tmp/uploads',
      },
    }

    mockLogger = {
      info: vi.fn(),
    }

    vi.doMock('multer', () => ({
      default: mockMulter,
    }))

    vi.doMock('@overleaf/settings', () => ({
      default: mockSettings,
    }))

    vi.doMock('@overleaf/logger', () => ({
      default: mockLogger,
    }))

    FileUploadMiddleware = (await import(modulePath)).default
  })

  it('configures a finite fieldArrayIndexLimit', function () {
    expect(mockMulter).toHaveBeenCalledOnce()
    expect(mockMulter).toHaveBeenCalledWith({
      dest: mockSettings.path.uploadFolder,
      limits: {
        fieldArrayIndexLimit: 10,
        fileSize: mockSettings.maxUploadSize,
        parts: 2,
      },
    })
  })

  it('returns 400 for LIMIT_FIELD_ARRAY_INDEX', function () {
    const req = {}
    const res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    }
    const next = vi.fn()
    mockUpload.single.mockReturnValue((req, res, cb) =>
      cb(new mockMulter.MulterError('LIMIT_FIELD_ARRAY_INDEX'))
    )

    FileUploadMiddleware.multerMiddleware(req, res, next)

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      error: 'invalid_upload_request',
    })
    expect(next).not.toHaveBeenCalled()
  })
})
