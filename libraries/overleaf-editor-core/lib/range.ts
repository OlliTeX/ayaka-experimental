import OError from '@overleaf/o-error'
import type { RawRange } from './types.ts'

class Range {
  pos: number
  length: number

  constructor(pos: number, length: number) {
    if (pos < 0 || length < 0) {
      throw new OError('Invalid range', { pos, length })
    }
    /** @readonly */
    this.pos = pos
    /** @readonly */
    this.length = length
  }

  get start(): number {
    return this.pos
  }

  get end(): number {
    return this.pos + this.length
  }

  /**
   * Is this range equal to the given range?
   */
  equals(other: Range): boolean {
    return this.pos === other.pos && this.length === other.length
  }

  startsAfter(range: Range): boolean {
    return this.start >= range.end
  }

  startIsAfter(pos: number): boolean {
    return this.start > pos
  }

  isEmpty(): boolean {
    return this.length === 0
  }

  /**
   * checks if the range contains a given range
   */
  contains(range: Range) {
    return this.start <= range.start && this.end >= range.end
  }

  /**
   * checks if the range contains a cursor (i.e. is not at the ends of the range)
   */
  containsCursor(cursor: number) {
    return this.start <= cursor && this.end >= cursor
  }

  /**
   * Does this range overlap another range?
   *
   * Overlapping means that the two ranges have at least one character in common
   *
   * @param other - the other range
   */
  overlaps(other: Range) {
    return this.start < other.end && this.end > other.start
  }

  /**
   * Does this range overlap the start of another range?
   *
   * @param other - the other range
   */
  overlapsStart(other: Range) {
    return this.start <= other.start && this.end > other.start
  }

  /**
   * Does this range overlap the end of another range?
   *
   * @param other - the other range
   */
  overlapsEnd(other: Range) {
    return this.start < other.end && this.end >= other.end
  }

  /**
   * checks if the range touches a given range
   */
  touches(range: Range) {
    return this.end === range.start || this.start === range.end
  }

  subtract(range: Range): Range {
    if (this.contains(range)) {
      return this.shrinkBy(range.length)
    }

    if (range.contains(this)) {
      return new Range(this.pos, 0)
    }

    if (range.overlaps(this)) {
      if (range.start < this.start) {
        const intersectedLength = range.end - this.start
        return new Range(range.pos, this.length - intersectedLength)
      } else {
        const intersectedLength = this.end - range.start
        return new Range(this.pos, this.length - intersectedLength)
      }
    }

    return new Range(this.pos, this.length)
  }

  canMerge(range: Range): boolean {
    return this.overlaps(range) || this.touches(range)
  }

  merge(range: Range) {
    if (!this.canMerge(range)) {
      throw new Error('Ranges cannot be merged')
    }
    const newPos = Math.min(this.pos, range.pos)
    const newEnd = Math.max(this.end, range.end)

    return new Range(newPos, newEnd - newPos)
  }

  /**
   * Moves the range by a given number
   */
  moveBy(length: number) {
    return new Range(this.pos + length, this.length)
  }

  /**
   * Extends the range by a given number
   */
  extendBy(extensionLength: number) {
    return new Range(this.pos, this.length + extensionLength)
  }

  /**
   * Shrinks the range by a given number
   */
  shrinkBy(shrinkLength: number) {
    const newLength = this.length - shrinkLength

    if (newLength < 0) {
      throw new Error('Cannot shrink range by more than its length')
    }

    return new Range(this.pos, newLength)
  }

  /**
   * Splits a range on the cursor and insert a range with the length provided
   */
  insertAt(cursor: number, length: number): [Range, Range, Range] {
    if (!this.containsCursor(cursor)) {
      throw new Error('The cursor must be contained in the range')
    }
    const rangeUpToCursor = new Range(this.pos, cursor - this.pos)
    const insertedRange = new Range(cursor, length)
    const rangeAfterCursor = new Range(
      cursor + length,
      this.length - rangeUpToCursor.length
    )
    return [rangeUpToCursor, insertedRange, rangeAfterCursor]
  }

  toRaw() {
    return {
      pos: this.pos,
      length: this.length,
    }
  }

  static fromRaw(raw: RawRange): Range {
    return new Range(raw.pos, raw.length)
  }

  /**
   * Splits a range into two ranges, at a given cursor
   */
  splitAt(cursor: number): [Range, Range] {
    if (!this.containsCursor(cursor)) {
      throw new Error('The cursor must be contained in the range')
    }
    const rangeUpToCursor = new Range(this.pos, cursor - this.pos)
    const rangeAfterCursor = new Range(
      cursor,
      this.length - rangeUpToCursor.length
    )
    return [rangeUpToCursor, rangeAfterCursor]
  }

  /**
   * Returns the intersection of this range with another range
   *
   * @param other - the other range
   * @return the intersection or null if the intersection is empty
   */
  intersect(other: Range): Range | null {
    if (this.contains(other)) {
      return other
    } else if (other.contains(this)) {
      return this
    } else if (other.overlapsStart(this)) {
      return new Range(this.pos, other.end - this.start)
    } else if (other.overlapsEnd(this)) {
      return new Range(other.pos, this.end - other.start)
    } else {
      return null
    }
  }
}

export default Range
