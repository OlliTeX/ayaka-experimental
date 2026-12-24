import check from 'check-types'
import { FileData } from './internal.ts'
import type { RawHollowStringFileData } from '../types.ts'
import type EditOperation from '../operation/edit_operation.ts'

const { assert } = check

class HollowStringFileData extends FileData {
  stringLength: number

  /**
   * @see FileData
   */
  constructor(stringLength: number) {
    super()
    assert.integer(stringLength, 'HollowStringFileData: bad stringLength')
    assert.greaterOrEqual(
      stringLength,
      0,
      'HollowStringFileData: low stringLength'
    )
    this.stringLength = stringLength
  }

  static fromRaw(raw: RawHollowStringFileData): HollowStringFileData {
    return new HollowStringFileData(raw.stringLength)
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawHollowStringFileData {
    return { stringLength: this.stringLength }
  }

  toStats(): Record<string, number> {
    return {
      stringLength: this.stringLength,
    }
  }

  /** @inheritdoc */
  getStringLength() {
    return this.stringLength
  }

  /** @inheritdoc */
  isEditable() {
    return true
  }

  /** @inheritdoc */
  async toHollow() {
    return this
  }

  /**
   * @inheritdoc
   */
  edit(operation: EditOperation) {
    this.stringLength = operation.applyToLength(this.stringLength)
  }
}

export default HollowStringFileData
