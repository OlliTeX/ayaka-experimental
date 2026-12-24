import Operation from './operation/index.ts'
import type Change from './change.ts'

/**
 * Rebase changes onto the changes another writer got in first.
 * Operation.transformMultiple rewrites both lists in place, so each of our
 * changes is transformed against theirs as they stand after our earlier ones.
 * Operations that become no-ops are pruned, and changes left empty are dropped.
 *
 * Only operations are rewritten. A change's origin, authors, v2Authors and
 * timestamp are kept, so a caller can recognise its own change after a rebase.
 *
 * @param ours modified in place
 * @param theirs the intervening changes, in version order
 * @return the subset of `ours` that still carries an operation
 */
function rebaseChanges(ours: Change[], theirs: Change[]): Change[] {
  for (const change of theirs) {
    const theirOperations = change.getOperations()
    for (const ourChange of ours) {
      Operation.transformMultiple(ourChange.getOperations(), theirOperations)
    }
  }

  const rebased: Change[] = []
  for (const change of ours) {
    const operations = change
      .getOperations()
      .filter(operation => !operation.isNoOp())
    if (operations.length === 0) continue
    change.setOperations(operations)
    rebased.push(change)
  }
  return rebased
}

export default rebaseChanges
