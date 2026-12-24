import check from 'check-types'
import File from '../file.ts'
import { Operation } from './internal.ts'
import type Snapshot from '../snapshot.ts'
import type {
  BlobStore,
  RawAddFileOperation,
  ReadonlyBlobStore,
} from '../types.ts'

const { assert } = check

/**
 * Adds a new file to a project.
 */
class AddFileOperation extends Operation {
  pathname: string
  file: File

  constructor(pathname: string, file: File) {
    super()
    assert.string(pathname, 'bad pathname')
    assert.object(file, 'bad file')

    this.pathname = pathname
    this.file = file
  }

  getPathname(): string {
    return this.pathname
  }

  /** @inheritdoc */
  getPathnames() {
    return [this.pathname]
  }

  /**
   * TODO
   */
  static fromRaw(raw: RawAddFileOperation): AddFileOperation {
    return new AddFileOperation(raw.pathname, File.fromRaw(raw.file)!)
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawAddFileOperation {
    return { pathname: this.pathname, file: this.file.toRaw() }
  }

  /**
   * @inheritdoc
   */
  getFile() {
    return this.file
  }

  /** @inheritdoc */
  findBlobHashes(blobHashes: Set<string>) {
    const hash = this.file.getHash()
    const rangesHash = this.file.getRangesHash()
    if (hash) blobHashes.add(hash)
    if (rangesHash) blobHashes.add(rangesHash)
  }

  /** @inheritdoc */
  async loadFiles(kind: string, blobStore: ReadonlyBlobStore) {
    await this.file.load(kind, blobStore)
  }

  async store(blobStore: BlobStore) {
    const rawFile = await this.file.store(blobStore)
    return { pathname: this.pathname, file: rawFile }
  }

  /**
   * @inheritdoc
   */
  applyTo(snapshot: Snapshot) {
    snapshot.addFile(this.pathname, this.file.clone())
  }
}
export default AddFileOperation
