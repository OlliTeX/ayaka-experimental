import _ from 'lodash'
import EditFileOperation from './operation/edit_file_operation.ts'
import type Operation from './operation/index.ts'
import type { PathOperations } from './build_path_operations.ts'

/** The operations that replace an entry's edit by hash. */
type Downgrade = (
  entry: PathOperations
) => Promise<{ before: Operation[]; after: Operation[] }>

/** Which edits to trade first: lower first, and heaviest first within a rank. */
type Rank = (entry: PathOperations) => number

/**
 * Keeps a change within `maxBytes` as its entries are taken one at a time:
 * while it doesn't fit, the held edit `rank` puts first is traded for a
 * replacement by hash.
 */
class ChangeBodyBudget {
  private readonly maxBytes: number
  private readonly downgrade: Downgrade
  private readonly rank: Rank
  private bytes: number
  private count: number
  /** the entries still holding an edit, in the order taken, with its weight */
  private readonly held: Array<{ entry: PathOperations; weight: number }> = []

  /** @param fixed the operations of the change that belong to no entry */
  constructor(
    fixed: Operation[],
    {
      maxBytes,
      downgrade,
      rank = () => 0,
    }: { maxBytes: number; downgrade: Downgrade; rank?: Rank }
  ) {
    this.maxBytes = maxBytes
    this.downgrade = downgrade
    this.rank = rank
    this.bytes = weighOperations(fixed)
    this.count = fixed.length
  }

  /** @param entry modified in place where its edit is traded */
  async take(entry: PathOperations): Promise<void> {
    const weight = weighOperations(entry.after)
    this.bytes += weighOperations(entry.before) + weight
    this.count += entry.before.length + entry.after.length
    if (holdsEdit(entry)) {
      this.held.push({ entry, weight })
    }

    while (!this.fits() && this.held.length > 0) {
      const [traded] = this.held.splice(this.nextToTrade(), 1)
      const { before, after } = await this.downgrade(traded.entry)
      this.bytes +=
        weighOperations(before) +
        weighOperations(after) -
        weighOperations(traded.entry.before) -
        traded.weight
      this.count +=
        before.length +
        after.length -
        traded.entry.before.length -
        traded.entry.after.length
      traded.entry.before = before
      traded.entry.after = after
    }
  }

  fits(): boolean {
    // A JSON array adds its brackets and a comma between each pair of elements.
    return (this.count === 0 ? 2 : this.bytes + this.count + 1) <= this.maxBytes
  }

  /** @return the index in `held` of the edit to trade first */
  private nextToTrade(): number {
    let next = 0
    for (let i = 1; i < this.held.length; i++) {
      const byRank =
        this.rank(this.held[i].entry) - this.rank(this.held[next].entry)
      if (
        byRank < 0 ||
        (byRank === 0 && this.held[i].weight > this.held[next].weight)
      ) {
        next = i
      }
    }
    return next
  }
}

function weighOperations(operations: Operation[]): number {
  return _.sumBy(operations, operation =>
    Buffer.byteLength(JSON.stringify(operation.toRaw()), 'utf8')
  )
}

function holdsEdit(entry: PathOperations): boolean {
  return entry.after.some(op => op instanceof EditFileOperation)
}

export { ChangeBodyBudget }
