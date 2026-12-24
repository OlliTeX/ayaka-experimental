import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import Path from 'node:path'
import FileSystemImportManager from './FileSystemImportManager.mjs'
import ProjectUploadManager from './ProjectUploadManager.mjs'
import SessionManager from '../Authentication/SessionManager.mjs'
import EditorController from '../Editor/EditorController.mjs'
import ProjectGetter from '../Project/ProjectGetter.mjs'
import ProjectHelper from '../Project/ProjectHelper.mjs'
import ProjectLocator from '../Project/ProjectLocator.mjs'
import TpdsProjectFlusher from '../ThirdPartyDataStore/TpdsProjectFlusher.mjs'
import SafePath from '../Project/SafePath.mjs'
import { fileTreeIsInHistory } from '../History/HistoryOTMigrationStages.mjs'
import { otMigrationStageForNewProject } from '../History/HistoryOTCreation.mjs'
import Settings from '@overleaf/settings'
import { InvalidZipFileError } from './ArchiveErrors.mjs'
import { expressify } from '@overleaf/promise-utils'
import {
  ConflictingHistoryChangeError,
  DuplicateNameError,
  FileTooLargeError,
  DocumentConversionError,
  FileTreeIsInHistoryError,
  TooManyFilesError,
  TooManyHistoryAttemptsError,
  UnprocessableHistoryChangeError,
} from '../Errors/Errors.js'
import DocumentConversionManager from './DocumentConversionManager.mjs'
import ProjectOptionsHandler from '../Project/ProjectOptionsHandler.mjs'
import AnalyticsManager from '../Analytics/AnalyticsManager.mjs'
import { multer, multerUploadHandler } from '../../infrastructure/Multer.mjs'
import { parseReq, z, zz } from '../../infrastructure/Validation.mjs'
import HttpErrorHandler from '../Errors/HttpErrorHandler.mjs'
import Modules from '../../infrastructure/Modules.mjs'
import { ProjectCreationSources } from '../Project/ProjectCreationSources.mjs'
import { namesAnotherTrackedChangeAuthor } from '@overleaf/editor-core'
import {
  BlobHashMismatchError,
  BlobTooLargeError,
} from '@overleaf/editor-core/lib/client'
import historyClient from '../History/HistoryV1Client.mjs'
import {
  applyEditorChange,
  editorChangeSchema,
} from '../History/EditorChange.mjs'

/**
 * @typedef {import('express').Request} Request
 * @typedef {import('express').Response} Response
 * @typedef {import('express').NextFunction} NextFunction
 */

const uploadMetaTypeSchema = z.string().optional()

const uploadProjectSchema = z.object({
  query: z.object({
    workspaceId: zz.objectId().optional(),
  }),
  body: z.strictObject({
    name: z.string().nonempty(),
    type: uploadMetaTypeSchema,
    relativePath: zz.filepath().or(z.literal('')).optional(),
  }),
  file: zz.uploadedFile(),
})

const uploadFileSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  query: z.object({
    folder_id: zz.objectId().optional(),
    // History-owned projects name the destination folder by pathname, plus the
    // snapshot version it was read at. '' is the project root.
    path: zz.safePath().or(z.literal('')).optional(),
    base_version: z.coerce.number().int().min(0).optional(),
  }),
  body: z.strictObject({
    // validated for presence/length by hand below (not schema-enforced),
    // so an invalid name keeps returning the existing friendly
    // {success:false, error:'invalid_filename'} response instead of a
    // generic validation error
    name: z.string().optional(),
    relativePath: zz.filepath().or(z.literal('')).optional(),
    type: uploadMetaTypeSchema,
    // Can be fully removed post history-ot
    targetFolderId: zz
      .objectId()
      .or(zz.safePath())
      .or(z.literal(''))
      .optional(),
  }),
  file: zz.uploadedFile().strip().omit({ originalname: true }),
})

const importDocumentSchema = z.object({
  query: z.object({
    // validated for the ['docx','markdown'] allowlist by hand below, so an
    // unsupported value keeps returning the existing friendly
    // {success:false, error:'invalid_import_type'} response
    type: z.string().optional(),
    workspaceId: zz.objectId().optional(),
  }),
  body: z.strictObject({
    name: z.string().nonempty(),
    relativePath: zz.filepath().or(z.literal('')).optional(),
    type: uploadMetaTypeSchema,
  }),
  file: zz.uploadedFile(),
})

const upload = multerUploadHandler({
  dest: Settings.path.uploadFolder,
  limits: {
    fileSize: Settings.maxUploadSize,
  },
})

const changeUpload = multerUploadHandler({
  dest: Settings.path.uploadFolder,
  limits: {
    fileSize: Settings.maxUploadSize,
    // NOTE: the proxy allows a request this much over the upload limit.
    fieldSize: 64 * 1024,
    // The file, and the ranges of a doc uploaded as a tracked insertion.
    files: 2,
  },
})

/**
 * Resolve the workspace a new project should be attached to, if any.
 *
 * Mirrors the validation ProjectController#newProject does for the same
 * workspaceId, so a zip/document import lands in the workspace the same way
 * a blank/example project does.
 *
 * @param {Request} req
 * @param {Response} res
 * @param {string} userId
 * @param {string | undefined} workspaceId
 * @return {Promise<{ ok: true, attributes: object } | { ok: false }>}
 */
async function _resolveWorkspaceForNewProject(req, res, userId, workspaceId) {
  if (workspaceId == null) {
    return { ok: true, attributes: {} }
  }
  const [workspace] = await Modules.promises.hooks.fire(
    'getWorkspaceForUser',
    userId,
    workspaceId
  )
  if (!workspace) {
    HttpErrorHandler.forbidden(req, res)
    return { ok: false }
  }
  return { ok: true, attributes: { workspace_ref: workspace._id } }
}

/**
 * @param {Request} req
 * @param {Response} res
 */
function uploadProject(req, res) {
  const timer = new metrics.Timer('project-upload')
  const userId = SessionManager.getLoggedInUserId(req.session)
  const { query, body, file } = parseReq(req, uploadProjectSchema, {
    logOnly: true,
  })
  const { path } = file
  const name = Path.basename(body.name, '.zip')

  return _resolveWorkspaceForNewProject(req, res, userId, query.workspaceId)
    .then(async workspace => {
      if (!workspace.ok) {
        return fs.unlink(path, function () {})
      }
      const otMigrationStage = await otMigrationStageForNewProject(req, res)

      return ProjectUploadManager.createProjectFromZipArchive(
        userId,
        name,
        path,
        {
          ...workspace.attributes,
          segmentation: { source: ProjectCreationSources.UPLOAD },
        },
        { otMigrationStage },
        function (error, project) {
          fs.unlink(path, function () {})
          timer.done()
          if (error != null) {
            logger.error(
              { err: error, filePath: path, fileName: name },
              'error uploading project'
            )
            if (error instanceof InvalidZipFileError) {
              return res.status(422).json({
                success: false,
                error: req.i18n.translate(error.message),
              })
            } else {
              return res.status(500).json({
                success: false,
                error: req.i18n.translate('upload_failed'),
              })
            }
          } else {
            return res.json({ success: true, project_id: project._id })
          }
        }
      )
    })
    .catch(error => {
      fs.unlink(path, function () {})
      logger.error(
        { err: error, filePath: path, fileName: name },
        'error uploading project'
      )
      res.status(500).json({
        success: false,
        error: req.i18n.translate('upload_failed'),
      })
    })
}

/**
 * Upload a file into a project whose files live in history.
 *
 * @param {Request} req
 * @param {Response} res
 * @param {object} opts
 * @param {object} opts.project
 * @param {string} opts.projectId
 * @param {string} opts.path where the uploaded file is on disk
 * @param {string} opts.name
 * @param {{pathname: string, baseVersion: number} | null} opts.destination
 * @param {any} opts.timer
 */
async function _uploadFileToHistory(
  req,
  res,
  { project, projectId, path, name, destination, timer }
) {
  const userId = SessionManager.getLoggedInUserId(req.session)

  try {
    if (!destination) {
      return res.status(409).json({
        success: false,
        error: 'invalid_upload_request',
      })
    }
    const { pathname } =
      await FileSystemImportManager.promises.addFileToHistory(path, {
        ...destination,
        userId,
        projectId,
        historyId: project.overleaf.history.id.toString(),
        trackChanges: ProjectHelper.isTrackChangesEnabledForUser(
          project.track_changes,
          userId
        ),
      })
    await TpdsProjectFlusher.promises.flushProjectToTpds(projectId)
    // No entity id or type: history addresses the file by pathname, and the
    // file tree gains it when the change comes back over the socket.
    return res.json({ success: true, path: pathname })
  } catch (error) {
    if (error.name === 'InvalidNameError') {
      return res.status(422).json({
        success: false,
        error: 'invalid_filename',
      })
    }
    if (
      error instanceof TooManyHistoryAttemptsError ||
      error instanceof ConflictingHistoryChangeError
    ) {
      // The client holds the snapshot it read the pathname from, so it must
      // retry; a 422 would wrongly say the file is invalid.
      logger.warn(
        { err: error, projectId, fileName: name, destination },
        'upload into history raced another change'
      )
      return res.status(409).json({
        success: false,
        error: 'project_changed',
      })
    }
    if (error instanceof FileTooLargeError) {
      return res.status(422).json({
        success: false,
        error: 'file_too_large',
      })
    }
    logger.error(
      { err: error, projectId, filePath: path, fileName: name, destination },
      'error uploading file into history'
    )
    return res.status(422).json({ success: false })
  } finally {
    timer.done()
    await fsPromises.unlink(path).catch(unlinkErr => {
      logger.warn({ err: unlinkErr, path }, 'error unlinking uploaded file')
    })
  }
}

/**
 * Where an upload goes in a project whose files live in history: the folder
 * pathname the client names, joined with the file's relative path, and the
 * snapshot version the folder was read at. History has no folder entities, so
 * nothing needs creating.
 *
 * @param {any} query
 * @param {any} body
 * @param {string} name
 * @return {{pathname: string, baseVersion: number} | null} null where the
 *         request names no path or no base version
 */
function _historyDestination(query, body, name) {
  const { path: folderPath, base_version: baseVersion } = query
  if (folderPath === undefined || baseVersion === undefined) {
    return null
  }

  // NOTE: Uppy sends a "null" string for `relativePath` when the file is not
  // nested in a folder.
  const { relativePath } = body
  const relativeDir =
    relativePath && relativePath !== 'null' ? Path.dirname(relativePath) : ''
  return {
    pathname: Path.join(folderPath, relativeDir, name),
    baseVersion,
  }
}

/**
 * Drop the multer temp file of an upload that is not going to be stored.
 *
 * Every path out of uploadFile that answers without storing the file has to do
 * this, or the file stays on disk for the life of the container.
 *
 * @param {string} path
 */
async function _discardUpload(path) {
  await fsPromises.unlink(path).catch(unlinkErr => {
    logger.warn({ err: unlinkErr, path }, 'error unlinking uploaded file')
  })
}

const uploadChangeSchema = z.object({
  params: z.strictObject({
    Project_id: zz.objectId(),
  }),
  body: z.strictObject({
    change: z
      .string()
      .transform((value, ctx) => {
        try {
          return JSON.parse(value)
        } catch {
          ctx.issues.push({ code: 'custom', message: 'not JSON', input: value })
          return z.NEVER
        }
      })
      .pipe(editorChangeSchema),
  }),
})

/**
 * A 422 carries an `error` only where no retry can succeed: the editor drops the
 * upload on it.
 *
 * @param {Request} req
 * @param {Response} res
 */
async function uploadChange(req, res) {
  const parts = /** @type {Express.Multer.File[]} */ (req.files ?? [])
  try {
    const { params, body } = parseReq(req, uploadChangeSchema)
    const projectId = params.Project_id
    const submitted = body.change

    const project = await ProjectGetter.promises.getProject(projectId, {
      overleaf: 1,
    })
    if (!project) return res.status(404).end()
    if (!fileTreeIsInHistory(project)) {
      return res.status(409).json({ error: 'invalid_upload_request' })
    }

    const userId = SessionManager.getLoggedInUserId(req.session)
    if (namesAnotherTrackedChangeAuthor(submitted.change.operations, userId)) {
      return res.status(422).json({ error: 'change_refused' })
    }

    const named = new Set()
    for (const operation of submitted.change.operations) {
      if (!('file' in operation)) continue
      named.add(operation.file.hash)
      if (operation.file.rangesHash) named.add(operation.file.rangesHash)
    }
    if (parts.some(part => !named.has(part.originalname))) {
      return res.status(400).json({ error: 'invalid_upload_request' })
    }

    const historyId = project.overleaf.history.id.toString()
    for (const part of parts) {
      try {
        await historyClient.putBlobFromFile(
          historyId,
          part.originalname,
          part.path
        )
      } catch (error) {
        if (error instanceof BlobHashMismatchError) {
          return res.status(422).json({ error: 'hash_mismatch' })
        }
        if (error instanceof BlobTooLargeError) {
          return res.status(422).json({ error: 'file_too_large' })
        }
        throw error
      }
    }

    try {
      const { status, latestVersion } = await applyEditorChange(
        projectId,
        userId,
        submitted
      )
      res.json({ status, latestVersion })
    } catch (error) {
      if (error instanceof ConflictingHistoryChangeError) {
        return res.status(409).json({ error: 'project_changed' })
      }
      if (error instanceof UnprocessableHistoryChangeError) {
        // Its content stays stored, named by no change.
        if (parts.length > 0) metrics.inc('upload-change-refused-after-blob')
        logger.warn({ err: error, projectId }, 'history refused an upload')
        return res.status(422).json({ error: 'change_refused' })
      }
      throw error
    }
  } finally {
    await Promise.all(parts.map(part => _discardUpload(part.path)))
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function uploadFile(req, res) {
  const timer = new metrics.Timer('file-upload')
  const { params, query, body, file } = parseReq(req, uploadFileSchema)
  const name = body.name
  const { path } = file
  const projectId = params.Project_id
  const userId = SessionManager.getLoggedInUserId(req.session)
  let folderId = query.folder_id
  if (
    name == null ||
    name.length === 0 ||
    name.length > 150 ||
    !SafePath.isCleanFilename(name)
  ) {
    await _discardUpload(path)
    return res.status(422).json({
      success: false,
      error: 'invalid_filename',
    })
  }

  const project = await ProjectGetter.promises.getProject(projectId, {
    overleaf: 1,
    track_changes: 1,
  })
  if (!project) {
    await _discardUpload(path)
    return res.status(404).json({
      success: false,
      error: 'project_not_found',
    })
  }
  if (fileTreeIsInHistory(project)) {
    return await _uploadFileToHistory(req, res, {
      project,
      projectId,
      path,
      name,
      destination: _historyDestination(query, body, name),
      timer,
    })
  }
  // A request aimed at the history file tree cannot be served against mongo's,
  // where a pathname means nothing.
  if ('path' in query) {
    await _discardUpload(path)
    return res.status(409).json({
      success: false,
      error: 'invalid_upload_request',
    })
  }

  try {
    // preserve the directory structure from an uploaded folder
    const { relativePath } = body
    // NOTE: Uppy sends a "null" string for `relativePath` when the file is not nested in a folder
    if (relativePath && relativePath !== 'null') {
      const { path } = await ProjectLocator.promises.findElement({
        project_id: projectId,
        element_id: folderId,
        type: 'folder',
      })
      const { lastFolder } = await EditorController.promises.mkdirp(
        projectId,
        Path.dirname(Path.join('/', path.fileSystem, relativePath)),
        userId
      )
      folderId = lastFolder._id
    }
  } catch (error) {
    await fsPromises.unlink(path).catch(unlinkErr => {
      logger.warn({ err: unlinkErr, path }, 'error unlinking uploaded file')
    })
    throw error
  }

  return FileSystemImportManager.addEntity(
    userId,
    projectId,
    folderId,
    name,
    path,
    true,
    function (error, entity) {
      fs.unlink(path, function () {})
      timer.done()
      if (error != null) {
        if (error.name === 'InvalidNameError') {
          return res.status(422).json({
            success: false,
            error: 'invalid_filename',
          })
        } else if (error instanceof DuplicateNameError) {
          return res.status(422).json({
            success: false,
            error: 'duplicate_file_name',
          })
        } else if (error instanceof TooManyFilesError) {
          return res.status(422).json({
            success: false,
            error: 'project_has_too_many_files',
          })
        } else if (error.message === 'folder_not_found') {
          return res.status(422).json({
            success: false,
            error: 'folder_not_found',
          })
        } else if (error instanceof FileTreeIsInHistoryError) {
          // The file tree moved into history after the gate read above; a
          // retry takes the history path.
          logger.warn(
            { err: error, projectId, fileName: name },
            'upload raced the migration of the file tree'
          )
          return res.status(409).json({
            success: false,
            error: 'project_changed',
          })
        } else {
          logger.error(
            {
              err: error,
              projectId,
              filePath: path,
              fileName: name,
              folderId,
            },
            'error uploading file'
          )
          return res.status(422).json({ success: false })
        }
      } else {
        return res.json({
          success: true,
          entity_id: entity?._id,
          entity_type: entity?.type,
          hash: entity?.hash,
        })
      }
    }
  )
}

/**
 * @param {Request} req
 * @param {Response} res
 */
async function importDocument(req, res) {
  const userId = SessionManager.getLoggedInUserId(req.session)
  const { query, body, file } = parseReq(req, importDocumentSchema, {
    logOnly: true,
  })
  const { path } = file
  const conversionType = query.type
  if (!['docx', 'markdown'].includes(conversionType)) {
    return res.status(400).json({
      success: false,
      error: req.i18n.translate('invalid_import_type'),
    })
  }

  const workspace = await _resolveWorkspaceForNewProject(
    req,
    res,
    userId,
    query.workspaceId
  )
  if (!workspace.ok) {
    await fsPromises.unlink(path).catch(unlinkErr => {
      logger.warn(
        { err: unlinkErr, path },
        'error unlinking uploaded file in importDocx'
      )
    })
    return
  }

  const name = Path.basename(body.name, Path.extname(body.name))
  const otMigrationStage = await otMigrationStageForNewProject(req, res)
  logger.debug({ path, userId, conversionType }, 'importing document file')
  try {
    const archivePath =
      await DocumentConversionManager.promises.convertDocumentToLaTeXZipArchive(
        path,
        userId,
        conversionType
      )
    try {
      const project =
        await ProjectUploadManager.promises.createProjectFromZipArchive(
          userId,
          name,
          archivePath,
          {
            ...workspace.attributes,
            segmentation: {
              source:
                conversionType === 'docx'
                  ? ProjectCreationSources.IMPORT_DOCX
                  : ProjectCreationSources.IMPORT_MARKDOWN,
            },
          },
          { otMigrationStage }
        )
      await ProjectOptionsHandler.promises.setCompiler(project._id, 'lualatex')
      AnalyticsManager.recordEventForSession(req.session, 'convert-format', {
        sourceFormat: conversionType,
        targetFormat: 'latex',
        status: 'success',
        operation: 'import',
      })
      res.json({ success: true, project_id: project._id })
    } finally {
      await fsPromises.unlink(archivePath).catch(unlinkErr => {
        logger.warn(
          { err: unlinkErr, archivePath },
          'error unlinking after docx conversion'
        )
      })
    }
  } catch (error) {
    AnalyticsManager.recordEventForSession(req.session, 'convert-format', {
      sourceFormat: conversionType,
      targetFormat: 'latex',
      status: 'failure',
      operation: 'import',
    })
    if (
      error instanceof FileTooLargeError ||
      error?.name === 'FileTooLargeError'
    ) {
      return res.status(422).json({
        success: false,
        error: req.i18n.translate('file_too_large'),
      })
    }
    if (error instanceof DocumentConversionError) {
      return res.status(422).json({
        success: false,
        error: error.message || req.i18n.translate('upload_failed'),
      })
    }
    logger.error({ error, userId }, 'unhandled error while importing document')
    res.status(500).json({
      success: false,
      error: req.i18n.translate('upload_failed'),
    })
  } finally {
    await fsPromises.unlink(path).catch(unlinkErr => {
      logger.warn(
        { err: unlinkErr, path },
        'error unlinking uploaded file in importDocx'
      )
    })
  }
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function multerMiddleware(req, res, next) {
  if (upload == null) {
    return res
      .status(500)
      .json({ success: false, error: req.i18n.translate('upload_failed') })
  }
  return upload.single('qqfile')(
    req,
    res,
    /** @param {any} err */ function (err) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res
          .status(422)
          .json({ success: false, error: req.i18n.translate('file_too_large') })
      }
      if (
        err instanceof multer.MulterError &&
        err.code === 'LIMIT_FIELD_ARRAY_INDEX'
      ) {
        return res
          .status(400)
          .json({ success: false, error: 'invalid_upload_request' })
      }
      if (err) {
        if (req.destroyed) {
          // Client disconnected during upload, nothing to do — but clean up
          // any file that multer may have written to disk already
          if (req.file?.path) {
            fs.unlink(req.file.path, function () {})
          }
          return
        }
        return next(err)
      }
      if (!req.file?.path) {
        logger.info({ req }, 'missing req.file.path on upload')
        return res
          .status(400)
          .json({ success: false, error: 'invalid_upload_request' })
      }
      next()
    }
  )
}

/**
 * @param {Request} req
 * @param {Response} res
 * @param {NextFunction} next
 */
function changeMulterMiddleware(req, res, next) {
  changeUpload.array('blob', 2)(
    req,
    res,
    /** @param {any} err */ function (err) {
      if (!err) return next()
      for (const part of /** @type {any[]} */ (req.files ?? [])) {
        fs.unlink(part.path, function () {})
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(422).json({ error: 'file_too_large' })
        }
        return res.status(400).json({ error: 'invalid_upload_request' })
      }
      // The client went away mid-upload, so there is nobody to answer.
      if (req.destroyed) return
      next(err)
    }
  )
}

export default {
  uploadProject,
  uploadFile: expressify(uploadFile),
  multerMiddleware,
  uploadChange: expressify(uploadChange),
  changeMulterMiddleware,
  importDocument: expressify(importDocument),
}
