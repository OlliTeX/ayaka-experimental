import check from 'check-types'
import pMap from 'p-map'
import Change from './change.ts'
import Snapshot from './snapshot.ts'
import type { BlobStore, RawHistory, ReadonlyBlobStore } from './types.ts'

const { assert } = check

class History {
  snapshot: Snapshot
  changes: Array<Change>

  /**
   * @constructor
   * @param changes
   *
   * @classdesc
   * A History is a {@link Snapshot} and a sequence of {@link Change}s that can
   * be applied to produce a new snapshot.
   */
  constructor(snapshot: Snapshot, changes: Array<Change>) {
    assert.instance(snapshot, Snapshot, 'bad snapshot')
    assert.maybe.array.of.instance(changes, Change, 'bad changes')

    this.snapshot = snapshot
    this.changes = changes || []
  }

  static fromRaw(raw: RawHistory): History {
    return new History(
      Snapshot.fromRaw(raw.snapshot),
      raw.changes.map(change => Change.mustFromRaw(change))
    )
  }

  toRaw(): RawHistory {
    return {
      snapshot: this.snapshot.toRaw(),
      changes: this.changes.map(change => change.toRaw()),
    }
  }

  getSnapshot(): Snapshot {
    return this.snapshot
  }

  getChanges(): Change[] {
    return this.changes
  }

  countChanges(): number {
    return this.changes.length
  }

  /**
   * Add changes to this history.
   */
  pushChanges(changes: Array<Change>) {
    this.changes.push.apply(this.changes, changes)
  }

  /**
   * If this History references blob hashes, either in the Snapshot or the
   * Changes, add them to the given set.
   */
  findBlobHashes(blobHashes: Set<string>) {
    this.snapshot.findBlobHashes(blobHashes)
    for (const change of this.changes) {
      change.findBlobHashes(blobHashes)
    }
  }

  /**
   * If this History contains any File objects, load them.
   *
   * @param kind see {File#load}
   */
  async loadFiles(kind: string, blobStore: ReadonlyBlobStore): Promise<void> {
    async function loadChangeFiles(changes: Change[]) {
      for (const change of changes) {
        await change.loadFiles(kind, blobStore)
      }
    }

    await Promise.all([
      this.snapshot.loadFiles(kind, blobStore),
      loadChangeFiles(this.changes),
    ])
  }

  /**
   * Return a version of this history that is suitable for long term storage.
   * This requires that we store the content of file objects in the provided
   * blobStore.
   *
   * @param concurrency applies separately to files, changes and
   *                               operations
   */
  async store(blobStore: BlobStore, concurrency?: number): Promise<RawHistory> {
    assert.maybe.number(concurrency, 'bad concurrency')

    async function storeChange(change: Change) {
      return await change.store(blobStore, concurrency)
    }

    const [rawSnapshot, rawChanges] = await Promise.all([
      this.snapshot.store(blobStore, concurrency),
      pMap(this.changes, storeChange, { concurrency: concurrency || 1 }),
    ])
    return {
      snapshot: rawSnapshot,
      changes: rawChanges,
    }
  }
}

export default History
