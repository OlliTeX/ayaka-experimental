// FIXME: replace bluebird with native promises
import BPromise from 'bluebird'
import type { Blob } from '@overleaf/editor-core'
import type { BlobStore } from './blob_store/index.ts'

/**
 * Wrapper for BlobStore that pre-fetches blob metadata to avoid making one
 * database call per blob lookup.
 */
class BatchBlobStore {
  blobStore: Pick<BlobStore, 'getBlob' | 'getBlobs'>
  blobs: Map<string, Blob>

  /**
   * @see BlobStore#getBlob
   */
  declare getBlob: (hash: string) => Promise<Blob | null | undefined>

  constructor(blobStore: Pick<BlobStore, 'getBlob' | 'getBlobs'>) {
    this.blobStore = blobStore
    this.blobs = new Map()
  }

  /**
   * Pre-fetch metadata for the given blob hashes.
   */
  preload(hashes: string[]): Promise<unknown> {
    return BPromise.each(this.blobStore.getBlobs(hashes), (blob: Blob) => {
      this.blobs.set(blob.getHash(), blob)
    })
  }
}

BatchBlobStore.prototype.getBlob = BPromise.method(
  function batchBlobStoreGetBlob(this: BatchBlobStore, hash: string) {
    const blob = this.blobs.get(hash)
    if (blob) return blob
    return this.blobStore.getBlob(hash)
  }
)

export default BatchBlobStore
