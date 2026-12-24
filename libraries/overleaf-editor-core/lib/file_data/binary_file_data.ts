import check from 'check-types'
import Blob from '../blob.ts'
import { FileData } from './internal.ts'
import type { RawBinaryFileData, RawFileData } from '../types.ts'

const { assert } = check

class BinaryFileData extends FileData {
  hash: string
  byteLength: number

  /**
   * @see FileData
   */
  constructor(hash: string, byteLength: number) {
    super()
    assert.match(hash, Blob.HEX_HASH_RX, 'BinaryFileData: bad hash')
    assert.integer(byteLength, 'BinaryFileData: bad byteLength')
    assert.greaterOrEqual(byteLength, 0, 'BinaryFileData: low byteLength')

    this.hash = hash
    this.byteLength = byteLength
  }

  static fromRaw(raw: RawBinaryFileData): BinaryFileData {
    return new BinaryFileData(raw.hash, raw.byteLength)
  }

  toStats(): Record<string, number> {
    return {
      hashes: 1,
      byteLength: this.byteLength,
    }
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawBinaryFileData {
    return { hash: this.hash, byteLength: this.byteLength }
  }

  /** @inheritdoc */
  getHash() {
    return this.hash
  }

  /** @inheritdoc */
  isEditable() {
    return false
  }

  /** @inheritdoc */
  getByteLength() {
    return this.byteLength
  }

  /** @inheritdoc */
  async toEager() {
    return this
  }

  /** @inheritdoc */
  async toLazy() {
    return this
  }

  /** @inheritdoc */
  async toHollow() {
    return FileData.createHollow(this.byteLength)
  }

  /** @inheritdoc */
  async store(): Promise<RawFileData> {
    return { hash: this.hash }
  }
}

export default BinaryFileData
