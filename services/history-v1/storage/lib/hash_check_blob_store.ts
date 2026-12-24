import { Blob, BlobStoreBase } from '@overleaf/editor-core'
import { blobHashFromString } from '@overleaf/editor-core/lib/blob_utils.js'

type RealBlobStore = {
  getString(hash: string): Promise<string>
  fetchBytes(hash: string): Promise<Uint8Array>
}

// We want to simulate applying all of the operations so we can return the
// resulting hashes to the caller for them to check. To do this, we need to be
// able to take the lazy files in the final snapshot, fetch their content, and
// compute the new content hashes. We don't, however, need to actually store
// that content; we just need to get the hash.
//
// A file's ranges go through here the same way its content does: reading one
// needs getObject, which the base class builds on fetchBytes, and hashing one
// again needs putObject, which is putString of its JSON. Without both, a project
// holding a tracked change or a comment could not be hashed at all.
class HashCheckBlobStore extends BlobStoreBase {
  realBlobStore: RealBlobStore

  constructor(realBlobStore: RealBlobStore) {
    super()
    this.realBlobStore = realBlobStore
  }

  async fetchString(hash: string): Promise<string> {
    return await this.realBlobStore.getString(hash)
  }

  async fetchBytes(hash: string): Promise<Uint8Array> {
    return await this.realBlobStore.fetchBytes(hash)
  }

  async putString(string: string): Promise<Blob> {
    return new Blob(
      blobHashFromString(string),
      Buffer.byteLength(string),
      string.length
    )
  }

  async putObject(obj: object): Promise<Blob> {
    return await this.putString(JSON.stringify(obj))
  }
}

export default HashCheckBlobStore
