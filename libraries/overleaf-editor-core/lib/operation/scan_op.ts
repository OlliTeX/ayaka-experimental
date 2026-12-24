import { containsNonBmpChars } from '../util.ts'

import {
  ApplyError,
  InvalidInsertionError,
  UnprocessableError,
} from '../errors.ts'
import ClearTrackingProps from '../file_data/clear_tracking_props.ts'
import TrackingProps from '../file_data/tracking_props.ts'
import type {
  RawScanOp,
  RawInsertOp,
  RawRetainOp,
  RawRemoveOp,
  TrackingDirective,
} from '../types.ts'

export type LengthApplyContext = {
  length: number
  inputCursor: number
  readonly inputLength: number
}

class ScanOp {
  constructor() {
    if (this.constructor === ScanOp) {
      throw new Error('Cannot instantiate abstract class')
    }
  }

  /**
   * Applies an operation to a length
   */
  applyToLength(current: LengthApplyContext): LengthApplyContext {
    throw new Error('abstract method')
  }

  toJSON(): RawScanOp {
    throw new Error('abstract method')
  }

  static fromJSON(raw: RawScanOp): ScanOp {
    if (isRetain(raw)) {
      return RetainOp.fromJSON(raw)
    } else if (isInsert(raw)) {
      return InsertOp.fromJSON(raw)
    } else if (isRemove(raw)) {
      return RemoveOp.fromJSON(raw)
    }
    throw new UnprocessableError(`Invalid ScanOp ${JSON.stringify(raw)}`)
  }

  /**
   * Tests whether two ScanOps are equal
   */
  equals(_other: ScanOp): boolean {
    return false
  }

  /**
   * Tests whether two ScanOps can be merged into a single operation
   * @returns
   */
  canMergeWith(other: ScanOp) {
    return false
  }

  /**
   * Merge two ScanOps into a single operation
   */
  mergeWith(_other: ScanOp): void {
    throw new Error('abstract method')
  }

  toString() {
    'ScanOp'
  }
}

class InsertOp extends ScanOp {
  insertion: string
  tracking: TrackingProps | undefined
  commentIds: string[] | undefined

  constructor(
    insertion: string,
    tracking: TrackingProps | undefined = undefined,
    commentIds: string[] | undefined = undefined
  ) {
    super()
    if (typeof insertion !== 'string') {
      throw new InvalidInsertionError('insertion must be a string')
    }
    if (containsNonBmpChars(insertion)) {
      throw new InvalidInsertionError('insertion contains non-BMP characters')
    }
    this.insertion = insertion
    this.tracking = tracking
    this.commentIds = commentIds
  }

  static fromJSON(op: RawInsertOp): InsertOp {
    if (typeof op === 'string') {
      return new InsertOp(op)
    }
    // It must be an object with an 'i' property.
    if (typeof op.i !== 'string') {
      throw new InvalidInsertionError(
        'insert operation must have a string property'
      )
    }
    return new InsertOp(
      op.i,
      op.tracking && TrackingProps.fromRaw(op.tracking),
      op.commentIds
    )
  }

  /**
   * @inheritdoc
   */
  applyToLength(current: LengthApplyContext): LengthApplyContext {
    current.length += this.insertion.length
    return current
  }

  /** @inheritdoc */
  equals(other: ScanOp) {
    if (!(other instanceof InsertOp)) {
      return false
    }
    if (this.insertion !== other.insertion) {
      return false
    }
    if (this.tracking) {
      if (!this.tracking.equals(other.tracking)) {
        return false
      }
    } else if (other.tracking) {
      return false
    }

    if (this.commentIds) {
      return (
        this.commentIds.length === other.commentIds?.length &&
        this.commentIds.every(id => other.commentIds?.includes(id))
      )
    }
    return !other.commentIds
  }

  canMergeWith(other: ScanOp): other is InsertOp {
    if (!(other instanceof InsertOp)) {
      return false
    }
    if (this.tracking) {
      if (!other.tracking || !this.tracking.canMergeWith(other.tracking)) {
        return false
      }
    } else if (other.tracking) {
      return false
    }
    if (this.commentIds) {
      return (
        this.commentIds.length === other.commentIds?.length &&
        this.commentIds.every(id => other.commentIds?.includes(id))
      )
    }
    return !other.commentIds
  }

  mergeWith(other: ScanOp) {
    if (!this.canMergeWith(other)) {
      throw new Error('Cannot merge with incompatible operation')
    }
    this.insertion += other.insertion
    if (this.tracking != null && other.tracking != null) {
      this.tracking = this.tracking.mergeWith(other.tracking)
    }
    // We already have the same commentIds
  }

  toJSON(): RawInsertOp {
    if (!this.tracking && !this.commentIds) {
      return this.insertion
    }
    const obj: RawInsertOp = { i: this.insertion }
    if (this.tracking) {
      obj.tracking = this.tracking.toRaw()
    }
    if (this.commentIds) {
      obj.commentIds = this.commentIds
    }
    return obj
  }

  toString() {
    return `insert '${this.insertion}'`
  }
}

class RetainOp extends ScanOp {
  length: number
  tracking: TrackingDirective | undefined

  constructor(
    length: number,
    tracking: TrackingDirective | undefined = undefined
  ) {
    super()
    if (length < 0) {
      throw new Error('length must be non-negative')
    }
    this.length = length
    this.tracking = tracking
  }

  /**
   * @inheritdoc
   */
  applyToLength(current: LengthApplyContext): LengthApplyContext {
    if (current.inputCursor + this.length > current.inputLength) {
      throw new ApplyError(
        "Operation can't retain more chars than are left in the string.",
        this.toJSON(),
        current.inputLength
      )
    }
    current.length += this.length
    current.inputCursor += this.length
    return current
  }

  static fromJSON(op: RawRetainOp): RetainOp {
    if (typeof op === 'number') {
      return new RetainOp(op)
    }
    // It must be an object with a 'r' property.
    if (typeof op.r !== 'number') {
      throw new Error('retain operation must have a number property')
    }
    if (op.tracking) {
      const tracking =
        op.tracking.type === 'none'
          ? new ClearTrackingProps()
          : TrackingProps.fromRaw(op.tracking)
      return new RetainOp(op.r, tracking)
    }
    return new RetainOp(op.r)
  }

  /** @inheritdoc */
  equals(other: ScanOp) {
    if (!(other instanceof RetainOp)) {
      return false
    }
    if (this.length !== other.length) {
      return false
    }
    if (this.tracking) {
      return this.tracking.equals(other.tracking)
    }
    return !other.tracking
  }

  canMergeWith(other: ScanOp): other is RetainOp {
    if (!(other instanceof RetainOp)) {
      return false
    }
    if (this.tracking) {
      if (!other.tracking || !this.tracking.canMergeWith(other.tracking)) {
        return false
      }
    } else if (other.tracking) {
      return false
    }
    return true
  }

  mergeWith(other: ScanOp) {
    if (!this.canMergeWith(other)) {
      throw new Error('Cannot merge with incompatible operation')
    }
    this.length += other.length
    if (this.tracking != null && other.tracking != null) {
      this.tracking = this.tracking.mergeWith(other.tracking)
    }
  }

  toJSON(): RawRetainOp {
    if (!this.tracking) {
      return this.length
    }
    return { r: this.length, tracking: this.tracking.toRaw() }
  }

  toString() {
    return `retain ${this.length}`
  }
}

class RemoveOp extends ScanOp {
  length: number

  constructor(length: number) {
    super()
    if (length < 0) {
      throw new Error('length must be non-negative')
    }
    this.length = length
  }

  /**
   * @inheritdoc
   */
  applyToLength(current: LengthApplyContext): LengthApplyContext {
    current.inputCursor += this.length
    return current
  }

  static fromJSON(op: RawRemoveOp): RemoveOp {
    if (typeof op !== 'number' || op > 0) {
      throw new Error('delete operation must be a negative number')
    }
    return new RemoveOp(-op)
  }

  /**
   * @inheritdoc
   */
  equals(other: ScanOp): boolean {
    if (!(other instanceof RemoveOp)) {
      return false
    }
    return this.length === other.length
  }

  canMergeWith(other: ScanOp): other is RemoveOp {
    return other instanceof RemoveOp
  }

  mergeWith(other: ScanOp) {
    if (!this.canMergeWith(other)) {
      throw new Error('Cannot merge with incompatible operation')
    }
    this.length += other.length
  }

  toJSON(): RawRemoveOp {
    return -this.length
  }

  toString() {
    return `remove ${this.length}`
  }
}

function isRetain(op: RawScanOp): op is RawRetainOp {
  return (
    (typeof op === 'number' && op > 0) ||
    (typeof op === 'object' &&
      'r' in op &&
      typeof op.r === 'number' &&
      op.r > 0)
  )
}

function isInsert(op: RawScanOp): op is RawInsertOp {
  return (
    typeof op === 'string' ||
    (typeof op === 'object' && 'i' in op && typeof op.i === 'string')
  )
}

function isRemove(op: RawScanOp): op is RawRemoveOp {
  return typeof op === 'number' && op < 0
}

export { ScanOp, InsertOp, RetainOp, RemoveOp, isRetain, isInsert, isRemove }
