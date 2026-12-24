import * as core from '@overleaf/editor-core'
import Settings from '@overleaf/settings'
import path from 'node:path'
import Stream from 'node:stream'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import OError from '@overleaf/o-error'
import objectPersistor from '@overleaf/object-persistor'
import logger from '@overleaf/logger'
import assert from './assert.ts'
import persistor from './persistor.ts'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import * as streams from './streams.ts'
import type { RawHistory } from '@overleaf/editor-core/lib/types'
import type { OldChunk } from './chunk_store/types.ts'

type Persistor = typeof persistor

const Chunk = core.Chunk

const gzip = promisify(zlib.gzip)
const gunzip = promisify(zlib.gunzip)

class LoadError extends OError {
  projectId: string
  chunkId: string

  constructor(projectId: string, chunkId: string, cause: unknown) {
    super(
      'HistoryStore: failed to load chunk history',
      { projectId, chunkId },
      cause
    )
    this.projectId = projectId
    this.chunkId = chunkId
  }
}

class StoreError extends OError {
  projectId: string
  chunkId: string

  constructor(projectId: string, chunkId: string, cause: unknown) {
    super(
      'HistoryStore: failed to store chunk history',
      { projectId, chunkId },
      cause
    )
    this.projectId = projectId
    this.chunkId = chunkId
  }
}

function getKey(projectId: string, chunkId: string): string {
  return path.join(projectKey.format(projectId), projectKey.pad(chunkId))
}

/**
 * Store and retreive raw {@link History} objects from bucket. Mainly used via the
 * {@link ChunkStore}.
 *
 * Histories are stored as gzipped JSON blobs, keyed on the project ID and the
 * ID of the Chunk that owns the history. The project ID is currently redundant,
 * but I think it might help in future if we have to shard on project ID, and
 * it gives us some chance of reconstructing histories even if there is a
 * problem with the chunk metadata in the database.
 *
 * @class
 */
export class HistoryStore {
  #persistor: Persistor
  #bucket: string
  constructor(persistor: Persistor, bucket: string) {
    this.#persistor = persistor
    this.#bucket = bucket
  }

  /**
   * Load the raw object for a History.
   */
  async loadRaw(projectId: string, chunkId: string): Promise<RawHistory> {
    assert.projectId(projectId, 'bad projectId')
    assert.chunkId(chunkId, 'bad chunkId')

    const key = getKey(projectId, chunkId)

    logger.debug({ projectId, chunkId }, 'loadRaw started')
    try {
      const buf = await streams.gunzipStreamToBuffer(
        await this.#persistor.getObjectStream(this.#bucket, key)
      )
      // FIXME: parse the chunk JSON with zod instead of returning it untyped
      return JSON.parse(buf.toString('utf-8'))
    } catch (err) {
      if (err instanceof objectPersistor.Errors.NotFoundError) {
        throw new Chunk.NotPersistedError(projectId)
      }
      throw new LoadError(projectId, chunkId, err)
    } finally {
      logger.debug({ projectId, chunkId }, 'loadRaw finished')
    }
  }

  async loadRawWithBuffer(
    projectId: string,
    chunkId: string
  ): Promise<{ buffer: Buffer; raw: RawHistory }> {
    assert.projectId(projectId, 'bad projectId')
    assert.chunkId(chunkId, 'bad chunkId')

    const key = getKey(projectId, chunkId)

    logger.debug({ projectId, chunkId }, 'loadBuffer started')
    try {
      const buf = await streams.readStreamToBuffer(
        await this.#persistor.getObjectStream(this.#bucket, key)
      )
      const unzipped = await gunzip(buf)
      return {
        buffer: buf,
        // FIXME: parse the chunk JSON with zod instead of returning it untyped
        raw: JSON.parse(unzipped.toString('utf-8')),
      }
    } catch (err) {
      if (err instanceof objectPersistor.Errors.NotFoundError) {
        throw new Chunk.NotPersistedError(projectId)
      }
      throw new LoadError(projectId, chunkId, err)
    } finally {
      logger.debug({ projectId, chunkId }, 'loadBuffer finished')
    }
  }

  /**
   * Compress and store a {@link History}.
   */
  async storeRaw(
    projectId: string,
    chunkId: string,
    rawHistory: RawHistory
  ): Promise<void> {
    assert.projectId(projectId, 'bad projectId')
    assert.chunkId(chunkId, 'bad chunkId')
    assert.object(rawHistory, 'bad rawHistory')

    const key = getKey(projectId, chunkId)

    logger.debug({ projectId, chunkId }, 'storeRaw started')

    const buf = await gzip(JSON.stringify(rawHistory))
    try {
      await this.#persistor.sendStream(
        this.#bucket,
        key,
        Stream.Readable.from([buf]),
        {
          contentType: 'application/json',
          contentEncoding: 'gzip',
          contentLength: buf.byteLength,
        }
      )
    } catch (err) {
      throw new StoreError(projectId, chunkId, err)
    } finally {
      logger.debug({ projectId, chunkId }, 'storeRaw finished')
    }
  }

  /**
   * Compress and store a {@link History}.
   */
  async cloneChunk(
    sourceProjectId: string,
    sourceChunkId: string,
    targetProjectId: string,
    targetChunkId: string
  ): Promise<void> {
    assert.projectId(targetProjectId, 'bad target projectId')
    assert.projectId(sourceProjectId, 'bad source projectId')
    assert.chunkId(targetChunkId, 'bad chunkId')
    assert.chunkId(sourceChunkId, 'bad chunkId')
    const dstKey = getKey(targetProjectId, targetChunkId)
    const srcKey = getKey(sourceProjectId, sourceChunkId)

    const info = {
      targetProjectId,
      sourceProjectId,
      sourceChunkId,
      targetChunkId,
      srcKey,
      dstKey,
    }
    logger.debug(info, 'cloneChunk started')

    try {
      await this.#persistor.copyObject(this.#bucket, srcKey, dstKey)
    } catch (err) {
      throw new StoreError(sourceProjectId, sourceChunkId, err)
    } finally {
      logger.debug(info, 'cloneChunk finished')
    }
  }

  /**
   * Delete multiple chunks from bucket. Expects an Array of objects with
   * projectId and chunkId properties
   */
  async deleteChunks(chunks: OldChunk[]): Promise<void> {
    logger.debug({ chunks }, 'deleteChunks started')
    try {
      await Promise.all(
        chunks.map(chunk => {
          const key = getKey(chunk.projectId, chunk.chunkId)
          return this.#persistor.deleteObject(this.#bucket, key)
        })
      )
    } finally {
      logger.debug({ chunks }, 'deleteChunks finished')
    }
  }
}

export const historyStore = new HistoryStore(
  persistor,
  Settings.chunkStore.bucket
)
