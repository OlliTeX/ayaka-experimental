import check from 'check-types'
import { Origin } from './internal.ts'
import type { RawRestoreFileOrigin } from '../types.ts'

const { assert } = check

class RestoreFileOrigin extends Origin {
  static readonly KIND = 'file-restore'

  version: number
  path: string
  timestamp: Date

  /**
   * @param version that was restored
   * @param path that was restored
   * @param timestamp from the restored version
   * @param historyClientId see {@link Origin}
   */
  constructor(
    version: number,
    path: string,
    timestamp: Date,
    historyClientId?: string
  ) {
    assert.integer(version, 'RestoreFileOrigin: bad version')
    assert.string(path, 'RestoreFileOrigin: bad path')
    assert.date(timestamp, 'RestoreFileOrigin: bad timestamp')

    super(RestoreFileOrigin.KIND, historyClientId)
    this.version = version
    this.path = path
    this.timestamp = timestamp
  }

  static fromRaw(raw: RawRestoreFileOrigin): RestoreFileOrigin {
    return new RestoreFileOrigin(
      raw.version,
      raw.path,
      new Date(raw.timestamp),
      raw.historyClientId
    )
  }

  /** @inheritdoc */
  toRaw() {
    return {
      ...super.toRaw(),
      version: this.version,
      path: this.path,
      timestamp: this.timestamp.toISOString(),
    }
  }

  getVersion(): number {
    return this.version
  }

  getPath(): string {
    return this.path
  }

  getTimestamp(): Date {
    return this.timestamp
  }
}

export default RestoreFileOrigin
