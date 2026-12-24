import check from 'check-types'
import Change from './change.ts'
import type { RawChange } from './types.ts'

export type RawChangeNote = {
  baseVersion: number
  change?: RawChange | null
}

const { assert } = check

/**
 * A `ChangeNote` is returned when the server has applied a {@link Change}.
 */
class ChangeNote {
  baseVersion: number
  change: Change | null | undefined

  /**
   * @param baseVersion the new base version for the change
   */
  constructor(baseVersion: number, change?: Change | null) {
    assert.integer(baseVersion, 'bad baseVersion')
    assert.maybe.instance(change, Change, 'bad change')

    this.baseVersion = baseVersion
    this.change = change
  }

  /**
   * For serialization.
   */
  toRaw(): RawChangeNote {
    return {
      baseVersion: this.baseVersion,
      change: this.change!.toRaw(),
    }
  }

  toRawWithoutChange(): RawChangeNote {
    return {
      baseVersion: this.baseVersion,
    }
  }

  static fromRaw(raw: RawChangeNote): ChangeNote {
    assert.integer(raw.baseVersion, 'bad raw.baseVersion')
    assert.maybe.object(raw.change, 'bad raw.changes')

    return new ChangeNote(raw.baseVersion, Change.fromRaw(raw.change))
  }

  getBaseVersion(): number {
    return this.baseVersion
  }

  getResultVersion(): number {
    return this.baseVersion + 1
  }

  getChange(): Change | null | undefined {
    return this.change
  }
}

export default ChangeNote
