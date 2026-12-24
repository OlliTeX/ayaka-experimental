import Settings from '@overleaf/settings'
import CompileManager from '../Compile/CompileManager.mjs'
import ClsiManager from '../Compile/ClsiManager.mjs'
import { getClsiServerIdFromResponse } from '../Compile/ClsiCookieManager.mjs'
import { getOutputFileURL } from '../Compile/ClsiURLHelpers.mjs'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import logger from '@overleaf/logger'
import Path from 'node:path'
import {
  fetchJsonWithResponse,
  fetchStreamWithResponse,
  RequestFailedError,
} from '@overleaf/fetch-utils'
import { pipeline } from 'node:stream/promises'
import OError from '@overleaf/o-error'
import FormData from 'form-data'
import { FileTooLargeError, DocumentConversionError } from '../Errors/Errors.js'

function extractClsiUserFacingError(error) {
  try {
    const parsed = JSON.parse(error.body)
    if (typeof parsed?.error === 'string') {
      return parsed.error
    }
  } catch {
    // body wasn't JSON
  }
  return undefined
}

// The CLSI may attach a machine-readable code (e.g. 'timeout') to a 422 so
// the frontend can explain the failure instead of showing the raw message.
function extractClsiErrorCode(error) {
  try {
    const parsed = JSON.parse(error.body)
    if (typeof parsed?.code === 'string') {
      return parsed.code
    }
  } catch {
    // body wasn't JSON
  }
  return undefined
}

function conversionErrorFromClsi(error) {
  return new DocumentConversionError(extractClsiUserFacingError(error), {
    code: extractClsiErrorCode(error),
  }).withCause(error)
}

async function convertDocumentToLaTeXZipArchive(path, userId, conversionType) {
  const clsiUrl = new URL(Settings.apis.clsi.url)
  const limits = await CompileManager.promises._getUserCompileLimits(userId)

  // Uncomment this and remove the line below when the deploy is done.
  // clsiUrl.pathname = '/convert/document-to-latex'
  clsiUrl.pathname =
    conversionType === 'docx'
      ? '/convert/docx-to-latex'
      : '/convert/document-to-latex'
  clsiUrl.searchParams.set('compileBackendClass', limits.compileBackendClass)
  clsiUrl.searchParams.set('compileGroup', limits.compileGroup)
  clsiUrl.searchParams.set('type', conversionType)

  const formData = new FormData()
  formData.append('qqfile', fs.createReadStream(path))

  logger.debug(
    { clsiUrl: clsiUrl.toString(), conversionType },
    'sending document to CLSI for conversion'
  )

  const outputFileName = crypto.randomUUID() + '_document-conversion' + '.zip'
  const outputPath = Path.join(Settings.path.dumpFolder, outputFileName)
  let outputStream
  const abortController = new AbortController()

  try {
    const { stream, response } = await fetchStreamWithResponse(clsiUrl, {
      method: 'POST',
      body: formData,
      signal: abortController.signal,
    })

    const contentLength = parseInt(response.headers.get('Content-Length'), 10)
    if (contentLength > Settings.maxUploadSize) {
      abortController.abort()
      stream.destroy()
      throw new FileTooLargeError({
        message: 'converted document archive too large',
        info: {
          size: contentLength,
        },
      })
    }

    outputStream = fs.createWriteStream(outputPath)

    await pipeline(stream, outputStream)
    logger.debug({ outputPath }, 'received converted file from CLSI')
  } catch (error) {
    logger.debug({ err: error }, 'error during document conversion')
    outputStream?.destroy()
    // Make sure to clean up the output file if conversion didn't work
    await fsPromises.unlink(outputPath).catch(() => {})

    if (error instanceof FileTooLargeError) {
      throw error
    }

    if (error?.response?.status === 422) {
      throw conversionErrorFromClsi(error)
    }

    throw new OError('document conversion failed').withCause(error)
  }

  return outputPath
}

/**
 * @param {string} projectId
 * @param {string} userId
 * @param {string} type
 * @param {Object} options
 * @param {boolean} options.compileFromHistory
 * @param {string} options.rootResourcePath
 * @return {Promise<{conversionId: string, buildId: string, clsiServerId: string|undefined, file: string}>}
 */
async function convertProjectToDocument(projectId, userId, type, options) {
  const limits = await CompileManager.promises._getUserCompileLimits(userId)
  try {
    return await convertProjectToDocumentOnce(
      projectId,
      userId,
      type,
      limits,
      options
    )
  } catch (err) {
    if (
      options.compileFromHistory &&
      err instanceof RequestFailedError &&
      err.response.status === 409
    ) {
      let baseHistoryVersion = -1
      try {
        ;({ baseHistoryVersion } = JSON.parse(err.body))
      } catch { /* empty */}
      return await convertProjectToDocumentOnce(
        projectId,
        userId,
        type,
        limits,
        { ...options, baseHistoryVersion }
      )
    }
    throw err
  }
}

async function convertProjectToDocumentOnce(
  projectId,
  userId,
  type,
  limits,
  options
) {
  const clsiRequest = await ClsiManager.promises.buildDocumentConversionRequest(
    projectId,
    userId,
    options
  )

  const clsiUrl = new URL(Settings.apis.clsi.url)
  clsiUrl.pathname = `/project/${projectId}/user/${userId}/download/project-to-document`
  clsiUrl.searchParams.set('type', type)
  clsiUrl.searchParams.set('responseFormat', 'json')
  clsiUrl.searchParams.set('compileBackendClass', limits.compileBackendClass)
  clsiUrl.searchParams.set('compileGroup', limits.compileGroup)

  logger.debug(
    { clsiUrl: clsiUrl.toString(), projectId, userId, type },
    'sending project to CLSI for document conversion'
  )

  let json, response
  try {
    ;({ json, response } = await fetchJsonWithResponse(clsiUrl, {
      method: 'POST',
      json: clsiRequest,
    }))
  } catch (error) {
    if (error?.response?.status === 422) {
      throw conversionErrorFromClsi(error)
    }
    throw error
  }
  const { conversionId, buildId, file } = json
  const clsiServerId = getClsiServerIdFromResponse(response)

  return { conversionId, buildId, clsiServerId, file }
}

async function streamConvertedProjectDocument({
  conversionId,
  buildId,
  clsiServerId,
  file,
}) {
  const downloadUrl = getOutputFileURL(
    conversionId,
    null,
    buildId,
    file,
    clsiServerId
  )

  const { stream, response } = await fetchStreamWithResponse(downloadUrl, {
    signal: AbortSignal.timeout(10 * 60_000),
  })
  const contentLength = parseInt(response.headers.get('Content-Length'), 10)

  return { stream, contentLength }
}

export default {
  promises: {
    convertDocumentToLaTeXZipArchive,
    convertProjectToDocument,
    streamConvertedProjectDocument,
  },
}
