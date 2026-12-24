import check from 'check-types'
import * as AuthorList from './author_list.ts'
import Change from './change.ts'
import Operation from './operation/index.ts'
import type { RawOperation } from './types.ts'

export type RawChangeRequest = {
  baseVersion: number
  operations: RawOperation[]
  untransformable?: boolean
  authors?: Array<number | null>
}

const { assert } = check

/**
 * A `ChangeRequest` is a list of {@link Operation}s that the server can apply
 * as a {@link Change}.
 *
 * If the change is marked as `untransformable`, then the server will not
 * attempt to transform it if it is out of date (i.e. if the baseVersion no
 * longer matches the project's latest version). For example, if the client
 * needs to ensure that a metadata property is set on exactly one file, it can't
 * do that reliably if there's a chance that other clients will also change the
 * metadata at the same time. The expectation is that if the change is rejected,
 * the client will retry on a later version.
 */
class ChangeRequest {
  authors: Array<number | null>
  baseVersion: number
  operations: Array<Operation>
  untransformable: boolean

  constructor(
    baseVersion: number,
    operations: Array<Operation>,
    untransformable?: boolean,
    authors?: Array<number | null>
  ) {
    assert.integer(baseVersion, 'bad baseVersion')
    assert.array.of.object(operations, 'bad operations')
    assert.maybe.boolean(untransformable, 'ChangeRequest: bad untransformable')
    // TODO remove authors once we have JWTs working --- pass as parameter to
    // makeChange instead
    authors = authors || []

    // check all are the same type
    AuthorList.assertV1(authors, 'bad authors')

    this.authors = authors
    this.baseVersion = baseVersion
    this.operations = operations
    this.untransformable = untransformable || false
  }

  /**
   * For serialization.
   */
  toRaw(): RawChangeRequest {
    return {
      baseVersion: this.baseVersion,
      operations: this.operations.map(operation => operation.toRaw()),
      untransformable: this.untransformable,
      authors: this.authors,
    }
  }

  static fromRaw(raw: RawChangeRequest): ChangeRequest {
    assert.array.of.object(raw.operations, 'bad raw.operations')
    return new ChangeRequest(
      raw.baseVersion,
      raw.operations.map(Operation.fromRaw),
      raw.untransformable,
      raw.authors
    )
  }

  getBaseVersion(): number {
    return this.baseVersion
  }

  isUntransformable(): boolean {
    return this.untransformable
  }

  makeChange(timestamp: Date): Change {
    return new Change(this.operations, timestamp, this.authors)
  }
}

export default ChangeRequest
