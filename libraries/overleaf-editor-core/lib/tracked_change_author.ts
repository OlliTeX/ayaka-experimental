import type { RawEditOperation, RawHashedOperation } from './types.ts'

/**
 * Whether a tracked insertion or deletion in `operations` names someone other
 * than `userId` as its author. History stores the author a client names, so a
 * server taking operations from a client must refuse these. Clearing tracking
 * names no author.
 *
 * @param operations - raw operations as a client sent them
 * @param userId - the user the client is signed in as, or null for an
 *   anonymous client, which can name no author
 */
export function namesAnotherTrackedChangeAuthor(
  operations: Array<RawEditOperation | RawHashedOperation>,
  userId: string | null
): boolean {
  return operations.some(
    operation =>
      'textOperation' in operation &&
      operation.textOperation.some(
        scanOp =>
          typeof scanOp === 'object' &&
          scanOp.tracking != null &&
          scanOp.tracking.type !== 'none' &&
          scanOp.tracking.userId !== userId
      )
  )
}
