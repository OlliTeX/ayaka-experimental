import type { TrackingPropsRawData, TrackingDirective } from '../types.ts'

class TrackingProps {
  type: 'insert' | 'delete'
  userId: string
  ts: Date

  constructor(type: 'insert' | 'delete', userId: string, ts: Date) {
    /**
     * @readonly
     */
    this.type = type
    /**
     * @readonly
     */
    this.userId = userId
    /**
     * @readonly
     */
    this.ts = ts
  }

  static fromRaw(raw: TrackingPropsRawData): TrackingProps {
    return new TrackingProps(raw.type, raw.userId, new Date(raw.ts))
  }

  toRaw(): TrackingPropsRawData {
    return {
      type: this.type,
      userId: this.userId,
      ts: this.ts.toISOString(),
    }
  }

  equals(other?: TrackingDirective): boolean {
    if (!(other instanceof TrackingProps)) {
      return false
    }
    return (
      this.type === other.type &&
      this.userId === other.userId &&
      this.ts.getTime() === other.ts.getTime()
    )
  }

  /**
   * Are these tracking props compatible with the other tracking props for merging
   * ranges?
   */
  canMergeWith(other: TrackingDirective): other is TrackingProps {
    if (!(other instanceof TrackingProps)) {
      return false
    }
    return this.type === other.type && this.userId === other.userId
  }

  /**
   * Merge two tracking props
   *
   * Assumes that `canMerge(other)` returns true
   */
  mergeWith(other: TrackingDirective) {
    if (!this.canMergeWith(other)) {
      throw new Error('Cannot merge with incompatible tracking props')
    }
    const ts = this.ts <= other.ts ? this.ts : other.ts
    return new TrackingProps(this.type, this.userId, ts)
  }
}

export default TrackingProps
