import check from 'check-types'
import { Origin } from './internal.ts'
import type { RawRestoreProjectOrigin } from '../types.ts'

const { assert } = check

class RestoreProjectOrigin extends Origin {
  static readonly KIND = 'project-restore'

  version: number
  timestamp: Date

  /**
   * @param version that was restored
   * @param timestamp from the restored version
   * @param historyClientId see {@link Origin}
   */
  constructor(version: number, timestamp: Date, historyClientId?: string) {
    assert.integer(version, 'RestoreProjectOrigin: bad version')
    assert.date(timestamp, 'RestoreProjectOrigin: bad timestamp')

    super(RestoreProjectOrigin.KIND, historyClientId)
    this.version = version
    this.timestamp = timestamp
  }

  static fromRaw(raw: RawRestoreProjectOrigin): RestoreProjectOrigin {
    return new RestoreProjectOrigin(
      raw.version,
      new Date(raw.timestamp),
      raw.historyClientId
    )
  }

  /** @inheritdoc */
  toRaw() {
    return {
      ...super.toRaw(),
      version: this.version,
      timestamp: this.timestamp.toISOString(),
    }
  }

  getVersion(): number {
    return this.version
  }

  getTimestamp(): Date {
    return this.timestamp
  }
}

export default RestoreProjectOrigin
