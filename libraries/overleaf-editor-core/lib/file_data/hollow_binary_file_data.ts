import check from 'check-types'
import { FileData } from './internal.ts'
import type { RawHollowBinaryFileData } from '../types.ts'

const { assert } = check

class HollowBinaryFileData extends FileData {
  byteLength: number

  /**
   * @see FileData
   */
  constructor(byteLength: number) {
    super()
    assert.integer(byteLength, 'HollowBinaryFileData: bad byteLength')
    assert.greaterOrEqual(byteLength, 0, 'HollowBinaryFileData: low byteLength')
    this.byteLength = byteLength
  }

  static fromRaw(raw: RawHollowBinaryFileData): HollowBinaryFileData {
    return new HollowBinaryFileData(raw.byteLength)
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawHollowBinaryFileData {
    return { byteLength: this.byteLength }
  }

  toStats(): Record<string, number> {
    return {
      byteLength: this.byteLength,
    }
  }

  /** @inheritdoc */
  getByteLength() {
    return this.byteLength
  }

  /** @inheritdoc */
  isEditable() {
    return false
  }

  /** @inheritdoc */
  async toHollow() {
    return this
  }
}

export default HollowBinaryFileData
