/**
 * The blob-store interface editor-core expects, backed by history-v1.
 * Blobs are classified as text or binary using history-v1's rules.
 */

import OError from '@overleaf/o-error'
import { Blob, BlobStoreBase } from '../../index.ts'
import {
  blobForFile,
  blobHashFromBuffer,
  getStringLengthOfBuffer,
} from '../blob_utils.ts'
import type { HistoryV1Client } from './client.ts'

export class HistoryV1BlobStore extends BlobStoreBase {
  private readonly client: HistoryV1Client
  private readonly historyId: string

  constructor(client: HistoryV1Client, historyId: string) {
    super()
    this.client = client
    this.historyId = historyId
  }

  /**
   * Always throws: history-v1 attaches blob metadata to every file it serves.
   */
  async getBlob(hash: string): Promise<never> {
    throw new OError('history served a file without its blob metadata', {
      historyId: this.historyId,
      hash,
    })
  }

  async fetchString(hash: string): Promise<string> {
    return await this.client.getBlobString(this.historyId, hash)
  }

  /**
   * Fetch a blob's content as bytes.
   */
  async fetchBytes(hash: string): Promise<Buffer> {
    return await this.client.getBlobBuffer(this.historyId, hash)
  }

  /**
   * Store content as a blob. Resolves only after the upload, since history-v1
   * rejects changes that reference missing blobs.
   */
  async putString(content: string): Promise<Blob> {
    const buffer = Buffer.from(content)
    const hash = blobHashFromBuffer(buffer)
    await this.client.putBlobFromString(this.historyId, hash, content)
    return new Blob(
      hash,
      buffer.byteLength,
      getStringLengthOfBuffer(buffer) ?? undefined
    )
  }

  /**
   * Store a JSON object.
   */
  async putObject(obj: object): Promise<Blob> {
    return await this.putString(JSON.stringify(obj))
  }

  /**
   * Store the file at `fsPath` as a blob, classified by content, not pathname.
   */
  async putFile(fsPath: string): Promise<Blob> {
    const blob = await blobForFile(fsPath)
    await this.client.putBlobFromFile(this.historyId, blob.getHash(), fsPath)
    return blob
  }
}

export default HistoryV1BlobStore
