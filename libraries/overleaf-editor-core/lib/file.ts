import _ from 'lodash'
import check from 'check-types'
import OError from '@overleaf/o-error'
import FileData from './file_data/index.ts'
import HashFileData from './file_data/hash_file_data.ts'
import StringFileData from './file_data/string_file_data.ts'
import type Blob from './blob.ts'
import type {
  BlobStore,
  ReadonlyBlobStore,
  RawFile,
  FileMetadata,
} from './types.ts'

import type CommentList from './file_data/comment_list.ts'
import type TextOperation from './operation/text_operation.ts'
import type TrackedChangeList from './file_data/tracked_change_list.ts'

export type FileGetContentOptions = { filterTrackedDeletes?: boolean }

const { assert } = check

class NotEditableError extends OError {
  constructor() {
    super('File is not editable')
  }
}

const loads = new WeakMap<File, Promise<void>>()

/**
 * A file in a {@link Snapshot}. A file has both data and metadata. There
 * are several classes of data that represent the various types of file
 * data that are supported, namely text and binary, and also the various
 * states that a file's data can be in, namely:
 *
 * 1. Hash only: all we know is the file's hash; this is how we encode file
 *    content in long term storage.
 * 2. Lazily loaded: the hash of the file, its length, and its type are known,
 *    but its content is not loaded. Operations are cached for application
 *    later.
 * 3. Eagerly loaded: the content of a text file is fully loaded into memory
 *    as a string.
 * 4. Hollow: only the byte and/or UTF-8 length of the file are known; this is
 *    used to allow for validation of operations when editing collaboratively
 *    without having to keep file data in memory on the server.
 */
class File {
  data: FileData
  metadata: FileMetadata

  /**
   * Blob hash for an empty file.
   *
   * Spelled out rather than read from `Blob.EMPTY_HASH`, which is the same value: a
   * static field initialised from another module's class is `undefined` wherever the
   * load order has that module still mid-load, and then everything comparing a hash
   * against this fails without saying anything.
   */
  static EMPTY_FILE_HASH: string = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'

  static NotEditableError = NotEditableError

  constructor(data: FileData, metadata?: FileMetadata) {
    assert.instance(data, FileData, 'File: bad data')

    this.data = data
    this.metadata = {}
    this.setMetadata(metadata || {})
  }

  static fromRaw(raw: RawFile): File
  static fromRaw(raw: RawFile | null | undefined): File | null
  static fromRaw(raw: RawFile | null | undefined): File | null {
    if (!raw) return null
    return new File(FileData.fromRaw(raw), raw.metadata)
  }

  static fromHash(
    hash: string,
    rangesHash?: string,
    metadata?: FileMetadata
  ): File {
    return new File(new HashFileData(hash, rangesHash), metadata)
  }

  static fromString(string: string, metadata?: FileMetadata): File {
    return new File(new StringFileData(string), metadata)
  }

  static createHollow(
    byteLength: number | null,
    stringLength?: number,

    metadata?: FileMetadata
  ): File {
    return new File(FileData.createHollow(byteLength, stringLength), metadata)
  }

  static createLazyFromBlobs(
    blob: Blob,
    rangesBlob?: Blob,
    metadata?: FileMetadata
  ): File {
    return new File(FileData.createLazyFromBlobs(blob, rangesBlob), metadata)
  }

  toRaw(): RawFile {
    const rawFileData: RawFile = this.data.toRaw()
    storeRawMetadata(this.metadata, rawFileData)
    return rawFileData
  }

  toStats(): Record<string, number> {
    const stats = this.data.toStats()
    if (!_.isEmpty(this.metadata)) {
      stats.nMetadata = 1
      // Note: Buffer does not exist in frontend. Use string length instead.
      stats.metadataSize = JSON.stringify(this.metadata).length
    }
    return stats
  }

  /**
   * Hexadecimal SHA-1 hash of the file's content, if known.
   */
  getHash(): string | null | undefined {
    return this.data.getHash()
  }

  /**
   * Hexadecimal SHA-1 hash of the ranges content (comments + tracked changes),
   * if known.
   */
  getRangesHash(): string | null | undefined {
    return this.data.getRangesHash()
  }

  /**
   * The content of the file, if it is known and if this file has UTF-8 encoded
   * content.
   */
  getContent(opts: FileGetContentOptions = {}): string | null | undefined {
    return this.data.getContent(opts)
  }

  /**
   * Whether this file has string content and is small enough to be edited using
   * {@link TextOperation}s.
   *
   * @return null if it is not currently known
   */
  isEditable(): boolean | null | undefined {
    return this.data.isEditable()
  }

  /**
   * The length of the file's content in bytes, if known.
   */
  getByteLength(): number | null | undefined {
    return this.data.getByteLength()
  }

  /**
   * The length of the file's content in characters, if known.
   */
  getStringLength(): number | null | undefined {
    return this.data.getStringLength()
  }

  /**
   * Return the metadata object for this file.
   */
  getMetadata(): FileMetadata {
    return this.metadata
  }

  /**
   * Set the metadata object for this file.
   */
  setMetadata(metadata: FileMetadata) {
    assert.object(metadata, 'File: bad metadata')
    this.metadata = metadata
  }

  /**
   * Edit this file, if possible.
   */
  edit(textOperation: TextOperation) {
    if (!this.data.isEditable()) throw new File.NotEditableError()
    this.data.edit(textOperation)
  }

  /**
   * Get the comments for this file.
   */
  getComments(): CommentList {
    return this.data.getComments()
  }

  /**
   * Get the tracked changes for this file.
   */
  getTrackedChanges(): TrackedChangeList {
    return this.data.getTrackedChanges()
  }

  /**
   * Clone a file.
   *
   * @return a new object of the same type
   */
  clone(): File {
    return File.fromRaw(this.toRaw()) as File
  }

  /**
   * Convert this file's data to the given kind. This may require us to load file
   * size or content from the given blob store, so this is an asynchronous
   * operation.
   *
   * Loads of a file run one at a time, in the order called, each converting
   * from the data the one before it left. A load of the kind already loaded
   * fetches nothing, and one that fails does not stop the next.
   *
   * @return for this
   */
  async load(kind: string, blobStore: ReadonlyBlobStore): Promise<File> {
    // One load at a time: two racing would each put their data in place, and
    // the slower would undo any edit made to the faster one's since.
    const loaded = (loads.get(this) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        this.data = await this.data.load(kind, blobStore)
      })
    loads.set(this, loaded)
    try {
      await loaded
    } finally {
      if (loads.get(this) === loaded) loads.delete(this)
    }
    return this
  }

  /**
   * Load the content of an editable file, answering with the data holding it.
   *
   * Only an editable file has content: any other kind is bytes addressed by
   * hash, and hollow data records the size of content it does not have. Both
   * answer {@link File#getContent} with null, which this rules out for its
   * caller -- what it answers with is the data that always has the content.
   *
   * @return the loaded data of this file
   * @throws {NotEditableError} where the file is not an editable doc
   */
  async loadEager(blobStore: ReadonlyBlobStore): Promise<StringFileData> {
    await this.load('eager', blobStore)
    if (!(this.data instanceof StringFileData)) {
      throw new File.NotEditableError()
    }
    return this.data
  }

  /**
   * Store the file's content in the blob store and return a raw file with
   * the corresponding hash. As a side effect, make this object consistent with
   * the hash.
   *
   * @return a raw HashFile
   */
  async store(blobStore: BlobStore): Promise<RawFile> {
    const raw: RawFile = await this.data.store(blobStore)
    storeRawMetadata(this.metadata, raw)
    return raw
  }
}

function storeRawMetadata(metadata: FileMetadata, raw: RawFile) {
  if (!_.isEmpty(metadata)) {
    raw.metadata = _.cloneDeep(metadata)
  }
}

export default File
