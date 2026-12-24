import _ from 'lodash'

import type Snapshot from './snapshot.ts'
import type { RawV2DocVersions } from './types.ts'

class V2DocVersions {
  data: RawV2DocVersions

  constructor(data: RawV2DocVersions) {
    this.data = data || {}
  }

  static fromRaw(raw?: RawV2DocVersions | null): V2DocVersions | undefined {
    if (!raw) return undefined
    return new V2DocVersions(raw)
  }

  toRaw(): RawV2DocVersions | null {
    if (!this.data) return null
    const raw = _.clone(this.data)
    return raw
  }

  /**
   * Clone this object.
   *
   * @return a new object of the same type
   */
  clone(): V2DocVersions | undefined {
    return V2DocVersions.fromRaw(this.toRaw())
  }

  applyTo(snapshot: Snapshot) {
    // Only update the snapshot versions if we have new versions
    if (!_.size(this.data)) return

    // Create v2DocVersions in snapshot if it does not exist
    // otherwise update snapshot v2docversions
    if (!snapshot.v2DocVersions) {
      snapshot.v2DocVersions = this.clone()
    } else {
      _.assign(snapshot.v2DocVersions.data, this.data)
    }
  }

  /**
   * Move or remove a doc.
   * Must be called after FileMap#moveFile, which validates the paths.
   */
  moveFile(pathname: string, newPathname: string) {
    for (const [id, v] of Object.entries(this.data)) {
      if (v.pathname !== pathname) continue

      if (newPathname === '') {
        delete this.data[id]
      } else {
        v.pathname = newPathname
      }
      break
    }
  }
}

export default V2DocVersions
