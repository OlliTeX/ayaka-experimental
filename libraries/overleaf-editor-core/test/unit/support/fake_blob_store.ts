import type { Blob } from '../../../index.ts'
import type { BlobStore } from '../../../lib/types.ts'

/**
 * Fake blob store for tests, to stub the methods a test needs
 */
class FakeBlobStore implements BlobStore {
  getBlob(hash: string): Promise<Blob | null> {
    throw new Error('Not implemented')
  }

  getString(hash: string): Promise<string> {
    throw new Error('Not implemented')
  }

  putString(content: string): Promise<Blob> {
    throw new Error('Not implemented')
  }

  getObject<T = unknown>(hash: string): Promise<T> {
    throw new Error('Not implemented')
  }

  putObject(obj: object): Promise<Blob> {
    throw new Error('Not implemented')
  }
}

export default FakeBlobStore
