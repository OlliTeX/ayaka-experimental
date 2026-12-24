import Range from '../range.ts'
import TextOperation from './text_operation.ts'
import TrackingProps from '../file_data/tracking_props.ts'
import ClearTrackingProps from '../file_data/clear_tracking_props.ts'
import type StringFileData from '../file_data/string_file_data.ts'
import type TrackedChange from '../file_data/tracked_change.ts'

/**
 * Builds a TextOperation from edits in document order, at positions in the
 * document before any edit. Besides tracking edits when trackingUserId is set:
 *
 * - deleting tracked-inserted text removes it, whoever inserted it
 * - a tracked deletion the edit crosses or ends against is kept with track
 *   changes off, and taken over by the editing user with it on, as in ShareJS
 * - an undo that re-inserts the start of a tracked deletion clears it instead,
 *   whoever owns it
 */
class TextOperationBuilder {
  /** The document before the edits */
  file: StringFileData
  /** Null when not tracking changes */
  trackingUserId: string | null
  timestamp: Date
  operation: TextOperation
  /** Position in the source document */
  pos: number
  /** Length difference between the target and source documents so far */
  delta: number

  constructor(
    file: StringFileData,
    {
      trackingUserId,
      timestamp,
    }: { trackingUserId: string | null; timestamp: Date }
  ) {
    this.file = file
    this.trackingUserId = trackingUserId
    this.timestamp = timestamp
    this.operation = new TextOperation()
    this.pos = 0
    this.delta = 0
  }

  /**
   * Replace `length` characters at `pos` with `text`.
   *
   * @param opts.undo - when the edit reverts an earlier one
   * @returns where the text sits in the target document
   */
  edit(
    pos: number,
    length: number,
    text: string,
    { undo = false }: { undo?: boolean } = {}
  ): number | undefined {
    if (length < 0) {
      throw new Error(`Negative length: ${length}`)
    }
    const end = pos + length
    const restored =
      undo && text.length > 0 ? this.findDeletionToRestore(end, text) : null

    let targetPos
    if (text.length > 0 && restored == null) {
      this.retainUntil(pos)
      this.operation.insert(text, {
        tracking:
          this.trackingUserId != null
            ? new TrackingProps('insert', this.trackingUserId, this.timestamp)
            : undefined,
        commentIds: this.commentIdsAt(pos),
      })
      targetPos = pos + this.delta
      this.delta += text.length
    }

    // An undo that restores a deletion leaves the deletions around it alone
    this.delete(pos, end, {
      takeOverDeletionsAs: restored == null ? this.trackingUserId : null,
    })

    if (restored != null) {
      this.retainUntil(restored.range.start)
      this.operation.retain(text.length, {
        tracking: new ClearTrackingProps(),
      })
      targetPos = restored.range.start + this.delta
      this.pos += text.length
    }

    return targetPos
  }

  finish(): TextOperation {
    this.retainUntil(this.file.getStringLength())
    return this.operation
  }

  /**
   * Delete [start, end), giving the tracked deletions it crosses or ends
   * against to `takeOverDeletionsAs` when that is set.
   */
  private delete(
    start: number,
    end: number,
    { takeOverDeletionsAs }: { takeOverDeletionsAs: string | null }
  ) {
    if (end === start) {
      return
    }
    if (end < start) {
      throw new Error(`End before start: ${end} < ${start}`)
    }
    if (takeOverDeletionsAs != null) {
      end = this.endOfDeletionsAt(end)
    }
    const range = new Range(start, end - start)
    let cursor = start
    for (const part of this.file.getTrackedChanges().intersectRange(range)) {
      this.deleteUntracked(cursor, part.range.start)
      if (part.tracking.type !== 'delete') {
        this.remove(part.range.start, part.range.end)
      } else if (takeOverDeletionsAs != null) {
        this.trackDeletion(
          part.range.start,
          part.range.end,
          takeOverDeletionsAs
        )
      } else {
        this.retainUntil(part.range.end)
      }
      cursor = part.range.end
    }
    this.deleteUntracked(cursor, end)
  }

  private deleteUntracked(start: number, end: number) {
    if (end === start) {
      return
    }
    if (end < start) {
      throw new Error(`End before start: ${end} < ${start}`)
    }
    if (this.trackingUserId != null) {
      this.trackDeletion(start, end, this.trackingUserId)
    } else {
      this.remove(start, end)
    }
  }

  private trackDeletion(start: number, end: number, userId: string) {
    this.retainUntil(start)
    this.operation.retain(end - start, {
      tracking: new TrackingProps('delete', userId, this.timestamp),
    })
    this.pos = end
  }

  /** End of the run of tracked deletions starting at `pos`, or `pos` */
  private endOfDeletionsAt(pos: number): number {
    let end = pos
    for (const change of this.file.getTrackedChanges().asSorted()) {
      if (change.range.start < end) {
        continue
      }
      if (change.range.start > end || change.tracking.type !== 'delete') {
        break
      }
      end = change.range.end
    }
    return end
  }

  private remove(start: number, end: number) {
    this.retainUntil(start)
    this.operation.remove(end - start)
    this.pos = end
    this.delta -= end - start
  }

  private retainUntil(pos: number) {
    if (pos < this.pos) {
      throw new Error(
        `Out of order: position ${pos} comes before current position ${this.pos}`
      )
    }
    this.operation.retain(pos - this.pos)
    this.pos = pos
  }

  /** The deletion in the run starting at `pos` whose text starts with `text` */
  private findDeletionToRestore(
    pos: number,
    text: string
  ): TrackedChange | null {
    const content = this.file.getContent()
    let cursor = pos
    for (const change of this.file.getTrackedChanges().asSorted()) {
      if (change.range.start < cursor) {
        continue
      }
      if (change.range.start > cursor || change.tracking.type !== 'delete') {
        break
      }
      if (
        text.length <= change.range.length &&
        content.startsWith(text, change.range.start)
      ) {
        return change
      }
      cursor = change.range.end
    }
    return null
  }

  /**
   * Ids of the comments `pos` is strictly inside. Keep in step with
   * getHistoryOpForInsert in document-updater's RangesManager.
   */
  private commentIdsAt(pos: number): string[] | undefined {
    const ids: string[] = []
    for (const comment of this.file.getComments()) {
      if (comment.ranges.some(range => range.start < pos && pos < range.end)) {
        ids.push(comment.id)
      }
    }
    return ids.length > 0 ? ids : undefined
  }
}

export default TextOperationBuilder
