import check from 'check-types'
import OError from '@overleaf/o-error'
import FileMap from './file_map.ts'
import V2DocVersions from './v2_doc_versions.ts'
import { hasDocumentMetadataFlag, isDocumentMetadata } from './file_metadata.ts'
import type { DOCUMENT_METADATA_KEYS } from './file_metadata.ts'
import type { BlobStore, RawSnapshot, ReadonlyBlobStore } from './types.ts'
import type Change from './change.ts'
import type TextOperation from './operation/text_operation.ts'
import type File from './file.ts'

const { assert } = check

const FILE_LOAD_CONCURRENCY = 50

class EditMissingFileError extends OError {}

/**
 * A Snapshot represents the state of a {@link Project} at a
 * particular version.
 */
class Snapshot {
  fileMap: FileMap
  projectVersion: string | undefined
  v2DocVersions: V2DocVersions | undefined
  timestamp: Date | null

  static PROJECT_VERSION_RX_STRING = '^[0-9]+\\.[0-9]+$'
  static PROJECT_VERSION_RX = new RegExp(Snapshot.PROJECT_VERSION_RX_STRING)
  static EditMissingFileError = EditMissingFileError

  static fromRaw(raw: RawSnapshot): Snapshot {
    assert.object(raw.files, 'bad raw.files')
    return new Snapshot(
      FileMap.fromRaw(raw.files),
      raw.projectVersion,
      V2DocVersions.fromRaw(raw.v2DocVersions),
      raw.timestamp ? new Date(raw.timestamp) : undefined
    )
  }

  toRaw() {
    const raw: RawSnapshot = {
      files: this.fileMap.toRaw(),
    }
    if (this.projectVersion) {
      raw.projectVersion = this.projectVersion
    }
    if (this.v2DocVersions) {
      raw.v2DocVersions = this.v2DocVersions.toRaw()
    }
    if (this.timestamp != null) {
      raw.timestamp = this.timestamp.toISOString()
    }
    return raw
  }

  constructor(
    fileMap?: FileMap,
    projectVersion?: string,
    v2DocVersions?: V2DocVersions,
    timestamp?: Date
  ) {
    assert.maybe.instance(fileMap, FileMap, 'bad fileMap')

    this.fileMap = fileMap || new FileMap({})
    this.projectVersion = projectVersion
    this.v2DocVersions = v2DocVersions
    this.timestamp = timestamp ?? null
  }

  getProjectVersion(): string | null | undefined {
    return this.projectVersion
  }

  setProjectVersion(projectVersion: string) {
    assert.maybe.match(
      projectVersion,
      Snapshot.PROJECT_VERSION_RX,
      'Snapshot: bad projectVersion'
    )
    this.projectVersion = projectVersion
  }

  getV2DocVersions(): V2DocVersions | null | undefined {
    return this.v2DocVersions
  }

  setV2DocVersions(v2DocVersions: V2DocVersions) {
    assert.maybe.instance(
      v2DocVersions,
      V2DocVersions,
      'Snapshot: bad v2DocVersions'
    )
    this.v2DocVersions = v2DocVersions
  }

  updateV2DocVersions(v2DocVersions: V2DocVersions) {
    // merge new v2DocVersions into this.v2DocVersions
    v2DocVersions.applyTo(this)
  }

  getTimestamp(): Date | null {
    return this.timestamp
  }

  setTimestamp(timestamp: Date) {
    this.timestamp = timestamp
  }

  /**
   * The underlying file map.
   */
  getFileMap(): FileMap {
    return this.fileMap
  }

  /**
   * The pathnames of all of the files.
   *
   * @return in no particular order
   */
  getFilePathnames(): Array<string> {
    return this.fileMap.getPathnames()
  }

  /**
   * Get a File by its pathname.
   * @see FileMap#getFile
   */
  getFile(pathname: string) {
    return this.fileMap.getFile(pathname)
  }

  /**
   * The pathname of the doc carrying a document flag (`main`, `mainBibliography`),
   * if this snapshot records one.
   *
   * Sorted, so that a project which somehow has two answers gives the same one
   * every time it is asked.
   */
  getPathnameWithDocFlag(
    key: (typeof DOCUMENT_METADATA_KEYS)[number]
  ): string | undefined {
    return this.getFilePathnames()
      .sort()
      .find(pathname => {
        const metadata = this.getFile(pathname)?.getMetadata()
        return (
          hasDocumentMetadataFlag(metadata, key) && isDocumentMetadata(metadata)
        )
      })
  }

  /**
   * Add the given file to the snapshot.
   * @see FileMap#addFile
   */
  addFile(pathname: string, file: File) {
    this.fileMap.addFile(pathname, file)
  }

  /**
   * Move or remove a file.
   * @see FileMap#moveFile
   */
  moveFile(pathname: string, newPathname: string) {
    this.fileMap.moveFile(pathname, newPathname)
    if (this.v2DocVersions) this.v2DocVersions.moveFile(pathname, newPathname)
  }

  /**
   * The number of files in the snapshot.
   */
  countFiles(): number {
    return this.fileMap.countFiles()
  }

  /**
   * Edit the content of an editable file.
   *
   * Throws an error if no file with the given name exists.
   */
  editFile(pathname: string, textOperation: TextOperation) {
    const file = this.fileMap.getFile(pathname)
    if (!file) {
      throw new Snapshot.EditMissingFileError(
        `can't find file for editing: ${pathname}`
      )
    }
    file.edit(textOperation)
  }

  /**
   * Apply all changes in sequence. Modifies the snapshot in place.
   *
   * Ignore recoverable errors (caused by historical bad data) unless opts.strict is true
   */
  applyAll(
    changes: Change[],
    opts?: {
      /** do not ignore recoverable errors */
      strict: boolean
    }
  ) {
    for (const change of changes) {
      change.applyTo(this, opts)
    }
  }

  /**
   * If the Files in this Snapshot reference blob hashes, add them to the given
   * set.
   */
  findBlobHashes(blobHashes: Set<string>) {
    function find(file: File) {
      const hash = file.getHash()
      const rangeHash = file.getRangesHash()
      if (hash) blobHashes.add(hash)
      if (rangeHash) blobHashes.add(rangeHash)
    }
    // TODO(das7pad): refine types to enforce no nulls in FileMapData
    // @ts-ignore
    this.fileMap.map(find)
  }

  /**
   * Load all of the files in this snapshot.
   *
   * @param kind see {File#load}
   * @return an object where keys are the pathnames and
   * values are the files in the snapshot
   */
  async loadFiles(
    kind: string,
    blobStore: ReadonlyBlobStore
  ): Promise<Record<string, File>> {
    function load(file: File) {
      return file.load(kind, blobStore)
    }
    // TODO(das7pad): refine types to enforce no nulls in FileMapData
    // @ts-ignore
    return await this.fileMap.mapAsync(load, FILE_LOAD_CONCURRENCY)
  }

  /**
   * Store each of the files in this snapshot and return the raw snapshot for
   * long term storage.
   */
  async store(blobStore: BlobStore, concurrency?: number): Promise<any> {
    assert.maybe.number(concurrency, 'bad concurrency')

    const projectVersion = this.projectVersion
    const rawV2DocVersions = this.v2DocVersions
      ? this.v2DocVersions.toRaw()
      : undefined

    function store(file: File) {
      return file.store(blobStore)
    }
    // TODO(das7pad): refine types to enforce no nulls in FileMapData
    // @ts-ignore
    const rawFiles = await this.fileMap.mapAsync(store, concurrency)
    return {
      files: rawFiles,
      projectVersion,
      v2DocVersions: rawV2DocVersions,
      timestamp: this.getTimestamp() ?? undefined,
    }
  }

  /**
   * Create a deep clone of this snapshot.
   */
  clone(): Snapshot {
    return Snapshot.fromRaw(this.toRaw())
  }
}

export default Snapshot
