import check from 'check-types'
import { FileData } from './internal.ts'
import CommentList from './comment_list.ts'
import TrackedChangeList from './tracked_change_list.ts'
import type {
  StringFileRawData,
  RawHashFileData,
  ReadWriteBlobStore,
  CommentRawData,
} from '../types.ts'
import type { TrackedChangeRawData, RangesBlob } from '../types.ts'
import type EditOperation from '../operation/edit_operation.ts'
import type { FileGetContentOptions } from '../file.ts'
import { utf8ByteLength } from '../util.ts'

const { assert } = check

class StringFileData extends FileData {
  content: string
  comments: CommentList
  trackedChanges: TrackedChangeList

  constructor(
    content: string,
    rawComments: CommentRawData[] = [],
    rawTrackedChanges: TrackedChangeRawData[] = []
  ) {
    super()
    assert.string(content)
    this.content = content
    this.comments = CommentList.fromRaw(rawComments)
    this.trackedChanges = TrackedChangeList.fromRaw(rawTrackedChanges)
  }

  static fromRaw(raw: StringFileRawData): StringFileData {
    return new StringFileData(
      raw.content,
      raw.comments || [],
      raw.trackedChanges || []
    )
  }

  /**
   * @inheritdoc
   */
  toRaw(): StringFileRawData {
    const raw: StringFileRawData = { content: this.content }

    if (this.comments.length) {
      raw.comments = this.comments.toRaw()
    }

    if (this.trackedChanges.length) {
      raw.trackedChanges = this.trackedChanges.toRaw()
    }

    return raw
  }

  toStats(): Record<string, number> {
    // Note: Buffer does not exist in frontend. Use string length instead.
    return {
      nContent: 1,
      contentSize: this.content.length,
      nComments: this.comments.length,
      commentsSize:
        this.comments.length > 0
          ? JSON.stringify(this.comments.toRaw()).length
          : 0,
      nTrackedChanges: this.trackedChanges.length,
      trackedChangesSize:
        this.trackedChanges.length > 0
          ? JSON.stringify(this.trackedChanges.toRaw()).length
          : 0,
    }
  }

  /** @inheritdoc */
  isEditable() {
    return true
  }

  /**
   * @inheritdoc
   */
  getContent(opts: FileGetContentOptions = {}) {
    let content = ''
    let cursor = 0
    if (opts.filterTrackedDeletes) {
      for (const tc of this.trackedChanges.asSorted()) {
        if (tc.tracking.type !== 'delete') {
          continue
        }
        if (cursor < tc.range.start) {
          content += this.content.slice(cursor, tc.range.start)
        }
        // skip the tracked change
        cursor = tc.range.end
      }
    }
    if (cursor < this.content.length) {
      content += this.content.slice(cursor)
    }
    return content
  }

  /**
   * Return docstore view of a doc: each line separated
   */
  getLines(): string[] {
    return this.getContent({ filterTrackedDeletes: true }).split('\n')
  }

  /** @inheritdoc */
  getByteLength() {
    return utf8ByteLength(this.content)
  }

  /** @inheritdoc */
  getStringLength() {
    return this.content.length
  }

  /**
   * @inheritdoc
   */
  edit(operation: EditOperation) {
    operation.apply(this)
  }

  /** @inheritdoc */
  getComments() {
    return this.comments
  }

  /** @inheritdoc */
  getTrackedChanges() {
    return this.trackedChanges
  }

  /**
   * @inheritdoc
   */
  async toEager(): Promise<StringFileData> {
    return this
  }

  /** @inheritdoc */
  async toHollow() {
    return FileData.createHollow(this.getByteLength(), this.getStringLength())
  }

  /**
   * @inheritdoc
   */
  async store(blobStore: ReadWriteBlobStore): Promise<RawHashFileData> {
    const blob = await blobStore.putString(this.content)
    if (this.comments.comments.size || this.trackedChanges.length) {
      const ranges: RangesBlob = {
        comments: this.getComments().toRaw(),
        trackedChanges: this.trackedChanges.toRaw(),
      }
      const rangesBlob = await blobStore.putObject(ranges)
      return { hash: blob.getHash(), rangesHash: rangesBlob.getHash() }
    }
    return { hash: blob.getHash() }
  }
}

export default StringFileData
