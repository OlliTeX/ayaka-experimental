import _ from 'lodash'
import check from 'check-types'
import { Operation } from './internal.ts'
import type Snapshot from '../snapshot.ts'
import type { FileMetadata } from '../types.ts'

const { assert } = check

/**
 * Moves or removes a file from a project.
 */
class SetFileMetadataOperation extends Operation {
  pathname: string
  metadata: FileMetadata

  constructor(pathname: string, metadata: FileMetadata) {
    super()
    assert.string(pathname, 'SetFileMetadataOperation: bad pathname')
    assert.object(metadata, 'SetFileMetadataOperation: bad metadata')

    this.pathname = pathname
    this.metadata = metadata
  }

  /**
   * @inheritdoc
   */
  toRaw() {
    return {
      pathname: this.pathname,
      metadata: _.cloneDeep(this.metadata),
    }
  }

  getPathname() {
    return this.pathname
  }

  /** @inheritdoc */
  getPathnames() {
    return [this.pathname]
  }

  getMetadata() {
    return this.metadata
  }

  /**
   * @inheritdoc
   */
  applyTo(snapshot: Snapshot) {
    const file = snapshot.getFile(this.pathname)
    if (!file) return
    file.setMetadata(this.metadata)
  }
}

export default SetFileMetadataOperation
