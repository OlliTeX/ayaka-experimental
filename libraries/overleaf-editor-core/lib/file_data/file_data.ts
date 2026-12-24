import check from 'check-types'
import Blob from '../blob.ts'
import {
  BinaryFileData,
  HashFileData,
  HollowBinaryFileData,
  HollowStringFileData,
  LazyStringFileData,
  StringFileData,
} from './internal.ts'
import type { BlobStore, ReadonlyBlobStore, RawFileData } from '../types.ts'

import type EditOperation from '../operation/edit_operation.ts'
import type CommentList from '../file_data/comment_list.ts'
import type TrackedChangeList from '../file_data/tracked_change_list.ts'
import type { FileGetContentOptions } from '../file.ts'

const { assert } = check

/**
 * Helper to represent the content of a file. This class and its subclasses
 * should be used only through {@link File}.
 */
class FileData {
  /** @see File.fromRaw */
  static fromRaw(raw: RawFileData) {
    // TODO(das7pad): can we teach typescript to understand our polymorphism?
    if (Object.prototype.hasOwnProperty.call(raw, 'hash')) {
      if (Object.prototype.hasOwnProperty.call(raw, 'byteLength'))
        // @ts-ignore
        return BinaryFileData.fromRaw(raw)
      if (Object.prototype.hasOwnProperty.call(raw, 'stringLength'))
        // @ts-ignore
        return LazyStringFileData.fromRaw(raw)
      // @ts-ignore
      return HashFileData.fromRaw(raw)
    }
    if (Object.prototype.hasOwnProperty.call(raw, 'byteLength'))
      // @ts-ignore
      return HollowBinaryFileData.fromRaw(raw)
    if (Object.prototype.hasOwnProperty.call(raw, 'stringLength'))
      // @ts-ignore
      return HollowStringFileData.fromRaw(raw)
    if (Object.prototype.hasOwnProperty.call(raw, 'content'))
      // @ts-ignore
      return StringFileData.fromRaw(raw)
    throw new Error('FileData: bad raw object ' + JSON.stringify(raw))
  }

  /** @see File.createHollow */
  static createHollow(byteLength: number | null, stringLength?: number) {
    if (stringLength == null) {
      return new HollowBinaryFileData(byteLength!)
    }
    return new HollowStringFileData(stringLength)
  }

  /**
   * @see File.createLazyFromBlob
   */
  static createLazyFromBlobs(blob: Blob, rangesBlob?: Blob) {
    assert.instance(blob, Blob, 'FileData: bad blob')
    const stringLength = blob.getStringLength()
    if (stringLength == null) {
      return new BinaryFileData(blob.getHash(), blob.getByteLength())
    }
    return new LazyStringFileData(
      blob.getHash(),
      rangesBlob?.getHash(),
      stringLength
    )
  }

  toRaw(): RawFileData {
    throw new Error('FileData: toRaw not implemented')
  }

  toStats(): Record<string, number> {
    throw new Error('FileData: toStats not implemented')
  }

  /**
   * @see File#getHash
   */

  getHash(): string | null | undefined {
    return null
  }

  /**
   * @see File#getHash
   */
  getRangesHash(): string | null | undefined {
    return null
  }

  /**
   * @see File#getContent
   */
  getContent(opts: FileGetContentOptions = {}): string | null | undefined {
    return null
  }

  /**
   * @see File#isEditable
   * @return null if it is not currently known
   */
  isEditable(): boolean | null | undefined {
    return null
  }

  /**
   * @see File#getByteLength
   */
  getByteLength(): number | null | undefined {
    return null
  }

  /**
   * @see File#getStringLength
   */
  getStringLength(): number | null | undefined {
    return null
  }

  /**
   * @see File#edit
   */
  edit(editOperation: EditOperation) {
    throw new Error('edit not implemented for ' + JSON.stringify(this))
  }

  /**
   * @function
   * @abstract
   * @see FileData#load
   */
  async toEager(blobStore: ReadonlyBlobStore): Promise<FileData> {
    throw new Error('toEager not implemented for ' + JSON.stringify(this))
  }

  /**
   * @function
   * @abstract
   * @see FileData#load
   */
  async toLazy(blobStore: ReadonlyBlobStore): Promise<FileData> {
    throw new Error('toLazy not implemented for ' + JSON.stringify(this))
  }

  /**
   * @function
   * @abstract
   * @see FileData#load
   */
  async toHollow(blobStore: ReadonlyBlobStore): Promise<FileData> {
    throw new Error('toHollow not implemented for ' + JSON.stringify(this))
  }

  /**
   * @see File#load
   */
  async load(kind: string, blobStore: ReadonlyBlobStore): Promise<FileData> {
    if (kind === 'eager') return await this.toEager(blobStore)
    if (kind === 'lazy') return await this.toLazy(blobStore)
    if (kind === 'hollow') return await this.toHollow(blobStore)
    throw new Error('bad file data load kind: ' + kind)
  }

  /**
   * @see File#store
   * @function
   * @return a raw HashFile
   * @abstract
   */
  async store(blobStore: BlobStore): Promise<RawFileData> {
    throw new Error('store not implemented for ' + JSON.stringify(this))
  }

  /**
   * @see File#getComments
   * @function
   * @abstract
   */
  getComments(): CommentList {
    throw new Error('getComments not implemented for ' + JSON.stringify(this))
  }

  /**
   * @see File#getTrackedChanges
   * @function
   * @abstract
   */
  getTrackedChanges(): TrackedChangeList {
    throw new Error(
      'getTrackedChanges not implemented for ' + JSON.stringify(this)
    )
  }
}

export default FileData
