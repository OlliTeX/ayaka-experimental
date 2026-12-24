import _ from 'lodash'
import check from 'check-types'
import OError from '@overleaf/o-error'
import Blob from '../blob.ts'
import { FileData } from './internal.ts'
import EagerStringFileData from './string_file_data.ts'
import EditOperation from '../operation/edit_operation.ts'
import EditOperationBuilder from '../operation/edit_operation_builder.ts'
import TextOperation from '../operation/text_operation.ts'
import type {
  BlobStore,
  ReadonlyBlobStore,
  RangesBlob,
  RawHashFileData,
  RawLazyStringFileData,
} from '../types.ts'

const { assert } = check

class LazyStringFileData extends FileData {
  hash: string
  rangesHash: string | undefined
  stringLength: number
  operations: EditOperation[]

  /**
   * @see FileData
   */
  constructor(
    hash: string,
    rangesHash: string | undefined,
    stringLength: number,
    operations?: Array<EditOperation>
  ) {
    super()
    assert.match(hash, Blob.HEX_HASH_RX)
    if (rangesHash) {
      assert.match(rangesHash, Blob.HEX_HASH_RX)
    }
    assert.greaterOrEqual(stringLength, 0)
    assert.maybe.array.of.instance(operations, EditOperation)

    this.hash = hash
    this.rangesHash = rangesHash
    this.stringLength = stringLength
    this.operations = operations || []
  }

  static fromRaw(raw: RawLazyStringFileData): LazyStringFileData {
    return new LazyStringFileData(
      raw.hash,
      raw.rangesHash,
      raw.stringLength,
      raw.operations && _.map(raw.operations, EditOperationBuilder.fromJSON)
    )
  }

  /**
   * @inheritdoc
   */
  toRaw(): RawLazyStringFileData {
    const raw: RawLazyStringFileData = {
      hash: this.hash,
      stringLength: this.stringLength,
    }
    if (this.rangesHash) {
      raw.rangesHash = this.rangesHash
    }
    if (this.operations.length) {
      raw.operations = _.map(this.operations, function (operation) {
        return operation.toJSON()
      })
    }
    return raw
  }

  toStats(): Record<string, number> {
    return {
      hashes: 1 + (this.rangesHash ? 1 : 0),
      stringLength: this.stringLength,
      nOperations: this.operations.length,
      operationsSize:
        this.operations.length > 0
          ? this.operations.reduce(
              // Note: Buffer does not exist in frontend. Use string length instead.
              (sum, op) => sum + JSON.stringify(op.toJSON()).length,
              0
            )
          : 0,
    }
  }

  /** @inheritdoc */
  getHash() {
    if (this.operations.length) return null
    return this.hash
  }

  /** @inheritdoc */
  getRangesHash() {
    if (this.operations.length) return null
    return this.rangesHash
  }

  /** @inheritdoc */
  isEditable() {
    return true
  }

  /**
   * For project quota checking, we approximate the byte length by the UTF-8
   * length for hollow files. This isn't strictly speaking correct; it is an
   * underestimate of byte length.
   */
  getByteLength(): number {
    return this.stringLength
  }

  /** @inheritdoc */
  getStringLength() {
    return this.stringLength
  }

  /**
   * Get the cached text operations that are to be applied to this file to get
   * from the content with its last known hash to its latest content.
   */
  getOperations(): Array<EditOperation> {
    return this.operations
  }

  /**
   * @inheritdoc
   */
  async toEager(blobStore: ReadonlyBlobStore): Promise<EagerStringFileData> {
    const [content, ranges] = await Promise.all([
      blobStore.getString(this.hash),
      this.rangesHash
        ? (blobStore.getObject(this.rangesHash) as Promise<RangesBlob>)
        : Promise.resolve(undefined),
    ])
    const file = new EagerStringFileData(
      content,
      ranges?.comments,
      ranges?.trackedChanges
    )
    try {
      applyOperations(this.operations, file)
    } catch (err) {
      const firstOp = this.operations[0]
      const firstOpBaseLength =
        firstOp instanceof TextOperation ? firstOp.baseLength : undefined
      throw OError.tag(err, 'failed to apply operations in toEager', {
        blobHash: this.hash,
        blobContentLength: content.length,
        metadataStringLength: this.stringLength,
        totalOperations: this.operations.length,
        firstOpBaseLength,
        contentMatchesMetadata: content.length === this.stringLength,
        contentMatchesFirstOp:
          typeof firstOpBaseLength === 'number'
            ? content.length === firstOpBaseLength
            : undefined,
      })
    }
    return file
  }

  /** @inheritdoc */
  async toLazy() {
    return this
  }

  /** @inheritdoc */
  async toHollow() {
    return FileData.createHollow(null, this.stringLength)
  }

  /** @inheritdoc */
  edit(operation: EditOperation) {
    try {
      this.stringLength = operation.applyToLength(this.stringLength)
    } catch (err) {
      const baseLength =
        operation instanceof TextOperation ? operation.baseLength : undefined
      throw OError.tag(err, 'failed to apply operation length in edit', {
        blobHash: this.hash,
        metadataStringLength: this.stringLength,
        operationBaseLength: baseLength,
        totalExistingOperations: this.operations.length,
      })
    }
    this.operations.push(operation)
  }

  /** @inheritdoc */
  async store(blobStore: BlobStore): Promise<RawHashFileData> {
    if (this.operations.length === 0) {
      const raw: RawHashFileData = { hash: this.hash }
      if (this.rangesHash) {
        raw.rangesHash = this.rangesHash
      }
      return raw
    }
    const eager = await this.toEager(blobStore)
    const raw = await eager.store(blobStore)
    this.hash = raw.hash
    this.rangesHash = raw.rangesHash
    this.operations.length = 0
    return raw
  }
}

function applyOperations(
  operations: EditOperation[],
  file: EagerStringFileData
): void {
  for (let i = 0; i < operations.length; i++) {
    try {
      operations[i].apply(file)
    } catch (err) {
      throw OError.tag(err, 'operation failed during applyOperations', {
        operationIndex: i,
        totalOperations: operations.length,
        currentContentLength: file.getStringLength(),
      })
    }
  }
}

export default LazyStringFileData
