import check from 'check-types'
import OError from '@overleaf/o-error'
import Blob from '../blob.ts'
import { FileData } from './internal.ts'
import type StringFileData from './string_file_data.ts'
import type LazyStringFileData from './lazy_string_file_data.ts'
import type HollowStringFileData from './hollow_string_file_data.ts'
import type { BlobStore, RawHashFileData } from '../types.ts'

const { assert } = check

class HashFileData extends FileData {
  hash: string
  rangesHash: string | undefined

  /**
   * @constructor
   * @see FileData
   */
  constructor(hash: string, rangesHash?: string) {
    super()
    assert.match(hash, Blob.HEX_HASH_RX, 'HashFileData: bad hash')
    if (rangesHash) {
      assert.match(
        rangesHash,
        Blob.HEX_HASH_RX,
        'HashFileData: bad ranges hash'
      )
    }
    this.hash = hash
    this.rangesHash = rangesHash
  }

  static fromRaw(raw: RawHashFileData) {
    return new HashFileData(raw.hash, raw.rangesHash)
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawHashFileData {
    const raw: RawHashFileData = { hash: this.hash }
    if (this.rangesHash) {
      raw.rangesHash = this.rangesHash
    }
    return raw
  }

  toStats(): Record<string, number> {
    return {
      hashes: 1 + (this.rangesHash ? 1 : 0),
    }
  }

  /**
   * @inheritdoc
   */
  getHash(): string {
    return this.hash
  }

  /**
   * @inheritdoc
   */
  getRangesHash(): string | undefined {
    return this.rangesHash
  }

  /**
   * @inheritdoc
   */
  async toEager(blobStore: BlobStore): Promise<StringFileData> {
    const lazyFileData = await this.toLazy(blobStore)
    return await lazyFileData.toEager(blobStore)
  }

  /**
   * @inheritdoc
   */
  async toLazy(blobStore: BlobStore): Promise<LazyStringFileData> {
    const [blob, rangesBlob] = await Promise.all([
      blobStore.getBlob(this.hash),
      this.rangesHash
        ? blobStore.getBlob(this.rangesHash)
        : Promise.resolve(undefined),
    ])
    if (rangesBlob === null) {
      throw OError.tag(new Blob.NotFoundError(this.rangesHash!), 'ranges blob')
    }
    if (!blob) throw new Blob.NotFoundError(this.hash)
    // TODO(das7pad): inline 2nd path of FileData.createLazyFromBlobs?
    // @ts-ignore
    return FileData.createLazyFromBlobs(blob, rangesBlob)
  }

  /**
   * @inheritdoc
   */
  async toHollow(blobStore: BlobStore): Promise<HollowStringFileData> {
    const blob = await blobStore.getBlob(this.hash)
    if (!blob) {
      throw new Blob.NotFoundError(this.hash)
    }
    // TODO(das7pad): inline 2nd path of FileData.createHollow?
    // @ts-ignore
    return FileData.createHollow(blob.getByteLength(), blob.getStringLength())
  }

  /**
   * @inheritdoc
   */
  async store(): Promise<RawHashFileData> {
    const raw: RawHashFileData = { hash: this.hash }
    if (this.rangesHash) {
      raw.rangesHash = this.rangesHash
    }
    return raw
  }
}

export default HashFileData
