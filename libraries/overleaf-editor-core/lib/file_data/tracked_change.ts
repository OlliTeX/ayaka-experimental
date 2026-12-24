import Range from '../range.ts'

import TrackingProps from './tracking_props.ts'
import type { TrackedChangeRawData } from '../types.ts'

class TrackedChange {
  range: Range
  tracking: TrackingProps

  constructor(range: Range, tracking: TrackingProps) {
    /**
     * @readonly
     */
    this.range = range
    /**
     * @readonly
     */
    this.tracking = tracking
  }

  static fromRaw(raw: TrackedChangeRawData): TrackedChange {
    return new TrackedChange(
      Range.fromRaw(raw.range),
      TrackingProps.fromRaw(raw.tracking)
    )
  }

  toRaw(): TrackedChangeRawData {
    return {
      range: this.range.toRaw(),
      tracking: this.tracking.toRaw(),
    }
  }

  /**
   * Checks whether the tracked change can be merged with another
   */
  canMerge(other: TrackedChange): boolean {
    if (!(other instanceof TrackedChange)) {
      return false
    }
    return (
      this.tracking.canMergeWith(other.tracking) &&
      this.range.touches(other.range) &&
      this.range.canMerge(other.range)
    )
  }

  /**
   * Merges another tracked change into this, updating the range and tracking
   * timestamp
   */
  merge(other: TrackedChange): TrackedChange {
    if (!this.canMerge(other)) {
      throw new Error('Cannot merge tracked changes')
    }
    return new TrackedChange(
      this.range.merge(other.range),
      this.tracking.mergeWith(other.tracking)
    )
  }

  /**
   * Return an equivalent tracked change whose extent is limited to the given
   * range
   *
   * @returns - the result or null if the intersection is empty
   */
  intersectRange(range: Range): TrackedChange | null {
    const intersection = this.range.intersect(range)
    if (intersection == null) {
      return null
    }
    return new TrackedChange(intersection, this.tracking)
  }
}

export default TrackedChange
