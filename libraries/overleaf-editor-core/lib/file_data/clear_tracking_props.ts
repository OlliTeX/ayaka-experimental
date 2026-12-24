import type { ClearTrackingPropsRawData, TrackingDirective } from '../types.ts'

class ClearTrackingProps {
  type: 'none'

  constructor() {
    this.type = 'none'
  }

  equals(other: unknown): other is ClearTrackingProps {
    return other instanceof ClearTrackingProps
  }

  canMergeWith(other: TrackingDirective): other is ClearTrackingProps {
    return other instanceof ClearTrackingProps
  }

  mergeWith(other: TrackingDirective) {
    return this
  }

  toRaw(): ClearTrackingPropsRawData {
    return { type: 'none' }
  }
}

export default ClearTrackingProps
