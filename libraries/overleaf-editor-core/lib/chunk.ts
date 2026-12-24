import check from 'check-types'
import OError from '@overleaf/o-error'
import History from './history.ts'
import type { BlobStore, RawChunk } from './types.ts'
import type Change from './change.ts'
import type Snapshot from './snapshot.ts'

const { assert } = check

class ConflictingEndVersion extends OError {
  clientEndVersion: number
  latestEndVersion: number

  constructor(clientEndVersion: number, latestEndVersion: number) {
    const message =
      'client sent updates with end_version ' +
      clientEndVersion +
      ' but latest chunk has end_version ' +
      latestEndVersion
    super(message, { clientEndVersion, latestEndVersion })
    this.clientEndVersion = clientEndVersion
    this.latestEndVersion = latestEndVersion
  }
}

class NotFoundError extends OError {
  projectId: string

  // `message` and `info` optional arguments allow children classes to override
  // these values, ensuring backwards compatibility with previous implementation
  // based on the `overleaf-error-type` library
  constructor(projectId: string, message?: string, info?: object) {
    const errorMessage = message || `no chunks for project ${projectId}`
    const errorInfo = info || { projectId }
    super(errorMessage, errorInfo)
    this.projectId = projectId
  }
}

class VersionNotFoundError extends NotFoundError {
  version: number

  constructor(projectId: string, version: number) {
    super(projectId, `chunk for ${projectId} v ${version} not found`, {
      projectId,
      version,
    })
    this.projectId = projectId
    this.version = version
  }
}

class BeforeTimestampNotFoundError extends NotFoundError {
  timestamp: Date

  constructor(projectId: string, timestamp: Date) {
    super(projectId, `chunk for ${projectId} timestamp ${timestamp} not found`)
    this.projectId = projectId
    this.timestamp = timestamp
  }
}

class NotPersistedError extends NotFoundError {
  constructor(projectId: string) {
    super(projectId, `chunk for ${projectId} not persisted yet`)
    this.projectId = projectId
  }
}

/**
 * A Chunk is a {@link History} that is part of a project's overall history. It
 * has a start and an end version that place its History in context.
 */
class Chunk {
  history: History
  startVersion: number

  static ConflictingEndVersion = ConflictingEndVersion
  static NotFoundError = NotFoundError
  static VersionNotFoundError = VersionNotFoundError
  static BeforeTimestampNotFoundError = BeforeTimestampNotFoundError
  static NotPersistedError = NotPersistedError

  constructor(history: History, startVersion: number) {
    assert.instance(history, History, 'bad history')
    assert.integer(startVersion, 'bad startVersion')

    this.history = history
    this.startVersion = startVersion
  }

  static fromRaw(raw: RawChunk): Chunk {
    return new Chunk(History.fromRaw(raw.history), raw.startVersion)
  }

  toRaw() {
    return { history: this.history.toRaw(), startVersion: this.startVersion }
  }

  /**
   * The history for this chunk.
   */
  getHistory(): History {
    return this.history
  }

  /**
   * {@see History#getSnapshot}
   */
  getSnapshot(): Snapshot {
    return this.history.getSnapshot()
  }

  /**
   * {@see History#getChanges}
   */
  getChanges(): Array<Change> {
    return this.history.getChanges()
  }

  /**
   * {@see History#pushChanges}
   */
  pushChanges(changes: Array<Change>) {
    this.history.pushChanges(changes)
  }

  /**
   * The version of the project after applying all changes in this chunk.
   *
   * @return non-negative, greater than or equal to start version
   */
  getEndVersion(): number {
    return this.startVersion + this.history.countChanges()
  }

  /**
   * The timestamp of the last change in this chunk
   */

  getEndTimestamp() {
    if (!this.history.countChanges()) return null
    return this.history.getChanges().slice(-1)[0].getTimestamp()
  }

  /**
   * The version of the project before applying all changes in this chunk.
   *
   * @return non-negative, less than or equal to end version
   */
  getStartVersion(): number {
    return this.startVersion
  }

  /**
   * The pathnames changed by this chunk after the given version. A rename
   * counts as changing both the old and the new pathname.
   *
   * The version must lie within this chunk. Earlier changes live in other
   * chunks, which this one cannot see.
   */
  getPathnamesChangedSince(version: number): Set<string> {
    assert.integer(version, 'bad version')
    if (version < this.startVersion || version > this.getEndVersion()) {
      throw new OError('version is outside the chunk', {
        version,
        startVersion: this.startVersion,
        endVersion: this.getEndVersion(),
      })
    }
    const pathnames = new Set<string>()

    for (const change of this.getChanges().slice(version - this.startVersion)) {
      for (const pathname of change.getPathnames()) {
        pathnames.add(pathname)
      }
    }
    return pathnames
  }

  /**
   * {@see History#loadFiles}
   */
  async loadFiles(kind: string, blobStore: BlobStore): Promise<void> {
    await this.history.loadFiles(kind, blobStore)
  }
}

export default Chunk
