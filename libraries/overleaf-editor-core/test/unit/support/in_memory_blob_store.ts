import Blob from '../../../lib/blob.ts'
import { blobHashFromString } from '../../../lib/blob_utils.ts'
import type { Blob as BlobType } from '../../../index.ts'

/**
 * In-memory blob store implementing the parts of the BlobStore interface used
 * by the build_*_operations builders and File#load('eager').
 */
class InMemoryBlobStore {
  blobs: Map<string, { content: string; blob: BlobType }>
  allowReads: any
  reads: string[]

  constructor({ allowReads = true }: { allowReads?: boolean } = {}) {
    this.blobs = new Map()
    this.allowReads = allowReads
    this.reads = []
  }

  async putString(content: string): Promise<BlobType> {
    const hash = blobHashFromString(content)
    const blob = new Blob(hash, Buffer.byteLength(content), content.length)
    this.blobs.set(hash, { content, blob })
    return blob
  }

  async putObject(obj: object): Promise<BlobType> {
    return await this.putString(JSON.stringify(obj))
  }

  /**
   * Store binary content, which has no string length.
   */
  async putBinary(content: string): Promise<BlobType> {
    const hash = blobHashFromString(content)
    const blob = new Blob(hash, Buffer.byteLength(content), undefined)
    this.blobs.set(hash, { content, blob })
    return blob
  }

  async getBlob(hash: string): Promise<BlobType | null> {
    return this.blobs.get(hash)?.blob ?? null
  }

  async getString(hash: string): Promise<string> {
    if (!this.allowReads) {
      throw new Error('unexpected blob read')
    }
    this.reads.push(hash)
    const entry = this.blobs.get(hash)
    if (entry == null) throw new Error(`no blob: ${hash}`)
    return entry.content
  }

  async getObject<T>(hash: string): Promise<T> {
    return JSON.parse(await this.getString(hash))
  }
}

export default InMemoryBlobStore
