import type { ISplitTest } from '../../models/SplitTest.mts'
import type { ObjectId } from 'mongodb'

type AssignmentMetadata = {
  phase?: 'alpha' | 'labs' | 'beta' | 'release'
  versionNumber?: number
  // only returned when `analyticsEnabled` is set to `true` on the current version
  // of the split test, and an assignment is queried for the user for the first time
  isFirstNonDefaultAssignment?: boolean
}

export type Assignment = {
  variant: string
  metadata: AssignmentMetadata
}

export type SplitTestAssignment = {
  variantName: string
  versionNumber: number
  phase: NonNullable<AssignmentMetadata['phase']>
  assignedAt?: Date
}

// Derived from the Mongoose schema in models/SplitTest.mts so they cannot
// drift from it. These are the plain data shapes, as returned by
// .toObject()/.lean(); the hydrated document type is SplitTestDoc, exported
// from models/SplitTest.mts.
export type SplitTestVersion = ISplitTest['versions'][number]
export type SplitTestVariant = SplitTestVersion['variants'][number]
// getRuntimeTests() reads via `.lean()`, which always includes `_id`.
export type SplitTestObject = ISplitTest & { _id: ObjectId }
