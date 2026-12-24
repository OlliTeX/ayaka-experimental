import _ from 'lodash'
import check from 'check-types'
import pMap from 'p-map'
import * as AuthorList from './author_list.ts'
import Operation from './operation/index.ts'
import Origin from './origin/index.ts'
import Snapshot from './snapshot.ts'
import FileMap from './file_map.ts'
import V2DocVersions from './v2_doc_versions.ts'
import type { BlobStore, RawChange, ReadonlyBlobStore } from './types.ts'

const { assert } = check

/**
 * A Change is a list of {@link Operation}s applied atomically by given
 * {@link Author}(s) at a given time.
 */
class Change {
  operations!: Operation[]
  timestamp!: Date
  authors!: Array<number | null>
  origin: Origin | null | undefined
  v2Authors!: Array<string | null>
  projectVersion: string | undefined
  v2DocVersions: V2DocVersions | null | undefined

  static PROJECT_VERSION_RX_STRING = '^[0-9]+\\.[0-9]+$'
  static PROJECT_VERSION_RX = new RegExp(Change.PROJECT_VERSION_RX_STRING)

  constructor(
    operations: Array<Operation>,
    timestamp: Date,
    authors?: Array<number | null>,
    origin?: Origin | null,
    v2Authors?: Array<string | null>,
    projectVersion?: string,
    v2DocVersions?: V2DocVersions | null
  ) {
    this.setOperations(operations)
    this.setTimestamp(timestamp)
    this.setAuthors(authors || [])
    this.setOrigin(origin)
    this.setV2Authors(v2Authors || [])
    this.setProjectVersion(projectVersion)
    this.setV2DocVersions(v2DocVersions)
  }

  /**
   * For serialization.
   */
  toRaw(): RawChange {
    const raw: RawChange = {
      operations: this.operations.map(operation => operation.toRaw()),
      timestamp: this.timestamp.toISOString(),
      authors: this.authors,
    }
    if (this.v2Authors) raw.v2Authors = this.v2Authors
    if (this.origin) raw.origin = this.origin.toRaw()
    if (this.projectVersion) raw.projectVersion = this.projectVersion
    const v2DocVersions = this.v2DocVersions?.toRaw()
    if (v2DocVersions) raw.v2DocVersions = v2DocVersions
    return raw
  }

  static fromRaw(raw: RawChange | null | undefined): Change | null {
    if (!raw) return null
    return Change.mustFromRaw(raw)
  }

  static mustFromRaw(raw: RawChange): Change {
    assert.array.of.object(raw.operations, 'bad raw.operations')
    assert.nonEmptyString(raw.timestamp, 'bad raw.timestamp')

    // Hack to clean up bad data where author id of some changes was 0, instead of
    // null. The root cause of the bug is fixed in
    // https://github.com/overleaf/write_latex/pull/3804 but the bad data persists
    // on S3
    let authors
    if (raw.authors) {
      authors = raw.authors.map(
        // Null represents an anonymous author
        author => (author === 0 ? null : author)
      )
    }

    return new Change(
      raw.operations.map(Operation.fromRaw),
      new Date(raw.timestamp),
      authors,
      raw.origin && Origin.fromRaw(raw.origin),
      raw.v2Authors,
      raw.projectVersion,
      raw.v2DocVersions && V2DocVersions.fromRaw(raw.v2DocVersions)
    )
  }

  getOperations(): Operation[] {
    return this.operations
  }

  setOperations(operations: Operation[]) {
    assert.array.of.object(operations, 'Change: bad operations')
    this.operations = operations
  }

  getTimestamp(): Date {
    return this.timestamp
  }

  setTimestamp(timestamp: Date) {
    assert.date(timestamp, 'Change: bad timestamp')
    this.timestamp = timestamp
  }

  /**
   * @return zero or more
   */
  getAuthors(): Array<number | null> {
    return this.authors
  }

  setAuthors(authors: Array<number | null>) {
    assert.array(authors, 'Change: bad author ids array')
    if (authors.length > 1) {
      assert.maybe.emptyArray(
        this.v2Authors,
        'Change: cannot set v1 authors if v2 authors is set'
      )
    }
    AuthorList.assertV1(authors, 'Change: bad author ids')

    this.authors = authors
  }

  /**
   * @return zero or more
   */
  getV2Authors(): Array<string | null> {
    return this.v2Authors
  }

  setV2Authors(v2Authors: Array<string | null>) {
    assert.array(v2Authors, 'Change: bad v2 author ids array')
    if (v2Authors.length > 1) {
      assert.maybe.emptyArray(
        this.authors,
        'Change: cannot set v2 authors if v1 authors is set'
      )
    }
    AuthorList.assertV2(v2Authors, 'Change: not a v2 author id')
    this.v2Authors = v2Authors
  }

  getOrigin(): Origin | null | undefined {
    return this.origin
  }

  setOrigin(origin: Origin | null | undefined) {
    assert.maybe.instance(origin, Origin, 'Change: bad origin')
    this.origin = origin
  }

  getProjectVersion(): string | undefined {
    return this.projectVersion
  }

  setProjectVersion(projectVersion: string | undefined) {
    assert.maybe.match(
      // check-types' declarations leave undefined out of what maybe accepts
      projectVersion as string,
      Change.PROJECT_VERSION_RX,
      'Change: bad projectVersion'
    )
    this.projectVersion = projectVersion
  }

  getV2DocVersions(): V2DocVersions | null | undefined {
    return this.v2DocVersions
  }

  setV2DocVersions(v2DocVersions: V2DocVersions | null | undefined) {
    assert.maybe.instance(
      v2DocVersions,
      V2DocVersions,
      'Change: bad v2DocVersions'
    )
    this.v2DocVersions = v2DocVersions
  }

  /**
   * If this Change references blob hashes, add them to the given set.
   */
  findBlobHashes(blobHashes: Set<string>) {
    for (const operation of this.operations) {
      operation.findBlobHashes(blobHashes)
    }
  }

  /**
   * The pathnames changed by this Change. A rename counts as changing both the
   * old and the new pathname. A pathname appears once per operation that
   * changes it, so it may repeat.
   */
  getPathnames(): string[] {
    return this.operations.flatMap(operation => operation.getPathnames())
  }

  /**
   * If this Change contains any File objects, load them.
   *
   * @param kind see {File#load}
   */
  async loadFiles(kind: string, blobStore: ReadonlyBlobStore): Promise<void> {
    for (const operation of this.operations) {
      await operation.loadFiles(kind, blobStore)
    }
  }

  /**
   * Append an operation to the end of the operations list.
   */
  pushOperation(operation: Operation): this {
    this.getOperations().push(operation)
    return this
  }

  /**
   * Apply this change to a snapshot. All operations are applied, and then the
   * snapshot version is increased.
   *
   * Recoverable errors (caused by historical bad data) are ignored unless
   * opts.strict is true
   *
   * @param snapshot modified in place
   */
  applyTo(
    snapshot: Snapshot,
    opts: {
      /** Do not ignore recoverable errors */
      strict?: boolean
    } = {}
  ) {
    // eslint-disable-next-line no-unused-vars
    for (const operation of this.iterativelyApplyTo(snapshot, opts)) {
      // Nothing to do: we're just consuming the iterator for the side effects
    }
  }

  /**
   * Generator that applies this change to a snapshot and yields each
   * operation after it has been applied.
   *
   * Recoverable errors (caused by historical bad data) are ignored unless
   * opts.strict is true
   *
   * @param snapshot modified in place
   */
  *iterativelyApplyTo(
    snapshot: Snapshot,
    opts: {
      /** Do not ignore recoverable errors */
      strict?: boolean
    } = {}
  ) {
    assert.object(snapshot, 'bad snapshot')

    for (const operation of this.operations) {
      try {
        operation.applyTo(snapshot)
      } catch (err) {
        const recoverable =
          err instanceof Snapshot.EditMissingFileError ||
          err instanceof FileMap.FileNotFoundError
        if (!recoverable || opts.strict) {
          throw err
        }
      }
      yield operation
    }

    // update project version if present in change
    if (this.projectVersion) {
      snapshot.setProjectVersion(this.projectVersion)
    }

    // update doc versions
    if (this.v2DocVersions) {
      snapshot.updateV2DocVersions(this.v2DocVersions)
    }

    snapshot.setTimestamp(this.timestamp)
  }

  /**
   * Transform this change to account for the fact that the other change occurred
   * simultaneously and was applied first.
   *
   * This change is modified in place (by transforming its operations).
   */
  transformAfter(other: Change) {
    assert.object(other, 'bad other')

    const thisOperations = this.getOperations()
    const otherOperations = other.getOperations()
    for (let i = 0; i < otherOperations.length; ++i) {
      for (let j = 0; j < thisOperations.length; ++j) {
        thisOperations[j] = Operation.transform(
          thisOperations[j],
          otherOperations[i]
        )[0]
      }
    }
  }

  clone(): Change {
    return Change.mustFromRaw(this.toRaw())
  }

  async store(blobStore: BlobStore, concurrency?: number): Promise<RawChange> {
    assert.maybe.number(concurrency, 'bad concurrency')

    const raw = this.toRaw()
    raw.authors = _.uniq(raw.authors)

    const rawOperations = await pMap(
      this.operations,
      operation => operation.store(blobStore),
      { concurrency: concurrency || 1 }
    )
    raw.operations = rawOperations
    return raw
  }

  canBeComposedWith(other: Change): boolean {
    const operations = this.getOperations()
    const otherOperations = other.getOperations()

    // We ignore complex changes with more than 1 operation
    if (operations.length > 1 || otherOperations.length > 1) return false

    return operations[0].canBeComposedWith(otherOperations[0])
  }
}

export default Change
