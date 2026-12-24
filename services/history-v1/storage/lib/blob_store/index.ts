import Settings from '@overleaf/settings'
import fs from 'node:fs'
import { ReadableString } from '@overleaf/stream-utils'
import * as core from '@overleaf/editor-core'
import {
  blobHashFromStream,
  blobHashFromString,
  getStringLengthOfFile,
} from '@overleaf/editor-core/lib/blob_utils.js'
import objectPersistor from '@overleaf/object-persistor'
import OError from '@overleaf/o-error'
const Blob = core.Blob

import assert from '../assert.ts'
import * as mongodb from '../mongodb.ts'
import persistor from '../persistor.ts'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import * as streams from '../streams.ts'
import * as postgresBackend from './postgres.ts'
import * as mongoBackend from './mongo.ts'
import logger from '@overleaf/logger'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import type { Readable } from 'node:stream'

type Backend = typeof postgresBackend | typeof mongoBackend

export const GLOBAL_BLOBS = new Map<
  string,
  { blob: core.Blob; demoted: boolean }
>()

/**
 * Empty content, which reads need nothing stored to answer.
 *
 * Its hash is a property of the content rather than of anything written, and every
 * project's empty file has it, so a read answers it from here rather than looking for
 * it: a file may reference it before anything has stored it. Writes are unchanged and
 * still store it, so a project that wrote empty content also has a blob for it; a read
 * answers the same either way.
 *
 * Left out of `GLOBAL_BLOBS` deliberately, because that is loaded from the database and
 * can be configured away, and because a global blob is fetched from the global bucket
 * rather than not fetched at all.
 */
const EMPTY_BLOB = new Blob(Blob.EMPTY_HASH, 0, 0)

export function makeGlobalKey(hash: string): string {
  return `${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash.slice(4)}`
}

export function makeProjectKey(projectId: string, hash: string): string {
  return `${projectKey.format(projectId)}/${hash.slice(0, 2)}/${hash.slice(2)}`
}

/**
 * Copy the data structures for a given project.
 */
async function cloneBlob(
  sourceProjectId: string,
  targetProjectId: string,
  hash: string
): Promise<void> {
  const bucket = Settings.blobStore.projectBucket
  const dst = makeProjectKey(targetProjectId, hash)
  const src = makeProjectKey(sourceProjectId, hash)
  const info = { targetProjectId, sourceProjectId, hash }
  logger.debug(info, 'cloneBlob started')
  try {
    await persistor.copyObject(bucket, src, dst)
  } finally {
    logger.debug(info, 'cloneBlob finished')
  }
}

async function uploadBlob(
  projectId: string,
  blob: core.Blob,
  stream: Readable,
  opts: Record<string, unknown> = {}
): Promise<void> {
  const bucket = Settings.blobStore.projectBucket
  const key = makeProjectKey(projectId, blob.getHash())
  logger.debug({ projectId, blob }, 'uploadBlob started')
  try {
    await persistor.sendStream(bucket, key, stream, {
      contentType: 'application/octet-stream',
      ...opts,
    })
  } finally {
    logger.debug({ projectId, blob }, 'uploadBlob finished')
  }
}

function getBlobLocation(
  projectId: string,
  hash: string
): { bucket: string; key: string } {
  if (GLOBAL_BLOBS.has(hash)) {
    return {
      bucket: Settings.blobStore.globalBucket,
      key: makeGlobalKey(hash),
    }
  } else {
    return {
      bucket: Settings.blobStore.projectBucket,
      key: makeProjectKey(projectId, hash),
    }
  }
}

/**
 * Returns the appropriate backend for the given project id
 *
 * Numeric ids use the Postgres backend.
 * Strings of 24 characters use the Mongo backend.
 */
function getBackend(projectId: string): Backend {
  if (assert.POSTGRES_ID_REGEXP.test(projectId)) {
    return postgresBackend
  } else if (assert.MONGO_ID_REGEXP.test(projectId)) {
    return mongoBackend
  } else {
    throw new OError('bad project id', { projectId })
  }
}

export async function makeBlobForFile(pathname: string): Promise<core.Blob> {
  const { size: byteLength } = await fs.promises.stat(pathname)
  const hash = await blobHashFromStream(
    byteLength,
    fs.createReadStream(pathname)
  )
  return new Blob(hash, byteLength)
}

async function deleteBlobsInBucket(projectId: string): Promise<void> {
  const bucket = Settings.blobStore.projectBucket
  const prefix = `${projectKey.format(projectId)}/`
  logger.debug({ projectId }, 'deleteBlobsInBucket started')
  try {
    await persistor.deleteDirectory(bucket, prefix)
  } finally {
    logger.debug({ projectId }, 'deleteBlobsInBucket finished')
  }
}

export async function loadGlobalBlobs(): Promise<void> {
  const blobs = await mongodb.globalBlobs.find()
  for await (const blob of blobs) {
    GLOBAL_BLOBS.set(blob._id, {
      blob: new Blob(blob._id, blob.byteLength, blob.stringLength),
      demoted: Boolean(blob.demoted),
    })
  }
}

/**
 * Return metadata for all blobs in the given projects
 */
export async function getProjectBlobsBatch(
  projectIds: Array<string | number>
): Promise<{ nBlobs: number; blobs: Map<string, core.Blob[]> }> {
  const mongoProjects: string[] = []
  const postgresProjects: number[] = []
  for (const projectId of projectIds) {
    if (typeof projectId === 'number') {
      postgresProjects.push(projectId)
    } else {
      mongoProjects.push(projectId)
    }
  }
  const [
    { nBlobs: nBlobsPostgres, blobs: blobsPostgres },
    { nBlobs: nBlobsMongo, blobs: blobsMongo },
  ] = await Promise.all([
    postgresBackend.getProjectBlobsBatch(postgresProjects),
    mongoBackend.getProjectBlobsBatch(mongoProjects),
  ])
  for (const [id, blobs] of blobsPostgres.entries()) {
    blobsMongo.set(id.toString(), blobs)
  }
  return { nBlobs: nBlobsPostgres + nBlobsMongo, blobs: blobsMongo }
}

/**
 * @classdesc
 * Fetch and store the content of files using content-addressable hashing. The
 * blob store manages both content and metadata (byte and UTF-8 length) for
 * blobs.
 */
export class BlobStore extends core.BlobStoreBase {
  projectId: string
  backend: Backend

  /**
   * @param projectId - the project for which we'd like to find blobs
   */
  constructor(projectId: string) {
    super()
    assert.projectId(projectId)
    this.projectId = projectId
    this.backend = getBackend(this.projectId)
  }

  /**
   * Set up the initial data structure for a given project
   */
  async initialize(): Promise<void> {
    await this.backend.initialize(this.projectId)
  }

  /**
   * Set up the initial data structure for a given project
   */
  async clone(
    sourceProjectId: string,
    onProgress: (progress: string) => void,
    signal: AbortSignal
  ): Promise<void> {
    const hashes = await this.backend.clone(sourceProjectId, this.projectId)
    onProgress(`blobs-metadata-imported: ${hashes.length}`)
    let done = 0
    await promiseMapWithLimit(50, hashes, async hash => {
      if (signal.aborted) return
      await cloneBlob(sourceProjectId, this.projectId, hash)
      done++
      onProgress(`blobs-copied: ${done}`)
    })
  }

  /**
   * Write a blob, if one does not already exist, with the given UTF-8 encoded
   * string content.
   */
  async putString(string: string): Promise<core.Blob> {
    assert.string(string, 'bad string')
    const hash = blobHashFromString(string)

    const existingBlob = await this._findBlobBeforeInsert(hash)
    if (existingBlob != null) {
      return existingBlob
    }
    const newBlob = new Blob(hash, Buffer.byteLength(string), string.length)
    // Note: the ReadableString is to work around a bug in the AWS SDK: it won't
    // allow Body to be blank.
    await uploadBlob(this.projectId, newBlob, new ReadableString(string))
    await this.backend.insertBlob(this.projectId, newBlob)
    return newBlob
  }

  /**
   * Write a blob, if one does not already exist, with the given file (usually a
   * temporary file).
   */
  async putFile(pathname: string): Promise<core.Blob> {
    assert.string(pathname, 'bad pathname')
    const newBlob = await makeBlobForFile(pathname)
    const existingBlob = await this._findBlobBeforeInsert(newBlob.getHash())
    if (existingBlob != null) {
      return existingBlob
    }
    const stringLength = await getStringLengthOfFile(
      newBlob.getByteLength(),
      pathname
    )
    // FIXME: type setStringLength() to accept null if null is valid here, instead of casting
    // null marks content that is not editable text and is stored as such
    newBlob.setStringLength(stringLength as number | undefined)
    await this.putBlob(pathname, newBlob)
    return newBlob
  }

  /**
   * Write a new blob, the stringLength must have been added already. It should
   * have been checked that the blob does not exist yet. Consider using
   * {@link putFile} instead of this lower-level method.
   */
  async putBlob(pathname: string, finializedBlob: core.Blob): Promise<void> {
    await uploadBlob(
      this.projectId,
      finializedBlob,
      fs.createReadStream(pathname)
    )
    await this.backend.insertBlob(this.projectId, finializedBlob)
  }

  /**
   * Stores an object as a JSON string in a blob.
   */
  async putObject(obj: object): Promise<core.Blob> {
    assert.object(obj, 'bad object')
    const string = JSON.stringify(obj)
    return await this.putString(string)
  }

  /**
   * Fetch a blob's content by its hash as a UTF-8 encoded string.
   *
   * @param hash - hexadecimal SHA-1 hash
   * @return promise for the content of the file
   */
  async fetchString(hash: string): Promise<string> {
    assert.blobHash(hash, 'bad hash')

    const projectId = this.projectId
    logger.debug({ projectId, hash }, 'getString started')
    try {
      const stream = await this.getStream(hash)
      const buffer = await streams.readStreamToBuffer(stream)
      return buffer.toString()
    } finally {
      logger.debug({ projectId, hash }, 'getString finished')
    }
  }

  /**
   * Fetch a blob by its hash as bytes.
   *
   * @param hash - hexadecimal SHA-1 hash
   * @return promise for the content of the file
   */
  async fetchBytes(hash: string): Promise<Buffer> {
    assert.blobHash(hash, 'bad hash')
    return await streams.readStreamToBuffer(await this.getStream(hash))
  }

  /**
   * Fetch a blob by its hash as a stream.
   *
   * Note that, according to the AWS SDK docs, this does not retry after initial
   * failure, so the caller must be prepared to retry on errors, if appropriate.
   *
   * @param hash - hexadecimal SHA-1 hash
   * @param opts - byte range to read
   * @return a stream to read the file
   */
  async getStream(
    hash: string,
    opts: { start?: number; end?: number } = {}
  ): Promise<NodeJS.ReadableStream> {
    assert.blobHash(hash, 'bad hash')
    if (hash === Blob.EMPTY_HASH) {
      // Any range of empty content is empty, so opts needs no honouring.
      return new ReadableString('')
    }

    const { bucket, key } = getBlobLocation(this.projectId, hash)
    try {
      const stream = await persistor.getObjectStream(bucket, key, opts)
      return stream
    } catch (err) {
      if (err instanceof objectPersistor.Errors.NotFoundError) {
        throw new Blob.NotFoundError(hash)
      }
      throw err
    }
  }

  /**
   * Read a blob metadata record by hexadecimal hash.
   *
   * @param hash - hexadecimal SHA-1 hash
   */
  async getBlob(hash: string): Promise<core.Blob | null | undefined> {
    assert.blobHash(hash, 'bad hash')
    if (hash === Blob.EMPTY_HASH) {
      return EMPTY_BLOB
    }
    const globalBlob = GLOBAL_BLOBS.get(hash)
    if (globalBlob != null) {
      return globalBlob.blob
    }
    const blob = await this.backend.findBlob(this.projectId, hash)
    return blob
  }

  async getBlobs(hashes: string[]): Promise<core.Blob[]> {
    assert.array(hashes, 'bad hashes')
    const nonGlobalHashes: string[] = []
    const blobs: core.Blob[] = []
    for (const hash of hashes) {
      if (hash === Blob.EMPTY_HASH) {
        blobs.push(EMPTY_BLOB)
        continue
      }
      const globalBlob = GLOBAL_BLOBS.get(hash)
      if (globalBlob != null) {
        blobs.push(globalBlob.blob)
      } else {
        nonGlobalHashes.push(hash)
      }
    }
    if (nonGlobalHashes.length === 0) {
      return blobs // to avoid unnecessary database lookup
    }
    const projectBlobs = await this.backend.findBlobs(
      this.projectId,
      nonGlobalHashes
    )
    blobs.push(...projectBlobs)
    return blobs
  }

  /**
   * Retrieve all blobs associated with the project.
   */
  async getProjectBlobs(): Promise<core.Blob[]> {
    const projectBlobs = await this.backend.getProjectBlobs(this.projectId)
    return projectBlobs
  }

  /**
   * Delete all blobs that belong to the project.
   */
  async deleteBlobs(): Promise<void> {
    await Promise.all([
      this.backend.deleteBlobs(this.projectId),
      deleteBlobsInBucket(this.projectId),
    ])
  }

  async _findBlobBeforeInsert(
    hash: string
  ): Promise<core.Blob | null | undefined> {
    const globalBlob = getActiveGlobalBlobIfExist(hash)
    if (globalBlob != null) {
      return globalBlob
    }
    const blob = await this.backend.findBlob(this.projectId, hash)
    return blob
  }

  /**
   * Copy an existing sourceBlob in this project to a target project.
   */
  async copyBlob(
    sourceBlob: core.Blob,
    targetProjectId: string
  ): Promise<void> {
    assert.instance(sourceBlob, Blob, 'bad sourceBlob')
    assert.projectId(targetProjectId, 'bad targetProjectId')
    const hash = sourceBlob.getHash()
    const sourceProjectId = this.projectId
    const { bucket, key: sourceKey } = getBlobLocation(sourceProjectId, hash)
    const destKey = makeProjectKey(targetProjectId, hash)
    const targetBackend = getBackend(targetProjectId)
    logger.debug({ sourceProjectId, targetProjectId, hash }, 'copyBlob started')
    try {
      await persistor.copyObject(bucket, sourceKey, destKey)
      await targetBackend.insertBlob(targetProjectId, sourceBlob)
    } finally {
      logger.debug(
        { sourceProjectId, targetProjectId, hash },
        'copyBlob finished'
      )
    }
  }
}

function getActiveGlobalBlobIfExist(hash: string): core.Blob | null {
  const globalBlob = GLOBAL_BLOBS.get(hash)
  if (globalBlob && !globalBlob.demoted) return globalBlob.blob
  return null
}

export { getStringLengthOfFile, getActiveGlobalBlobIfExist }
