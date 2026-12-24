/**
 * A file seen from outside: its blob hash, which is git's blob sha for the same
 * bytes, and its size where known. A `\r\n` doc hashes differently from
 * history's `\n` copy, so it reads as changed until written back.
 */
export type SyncFileEntry = { hash: string; byteLength?: number }

export type SyncDelta = {
  /** pathnames that are new, or hold different content */
  upserts: Array<{ pathname: string } & SyncFileEntry>
  removals: string[]
  /** a pathname that went away and a new one with the same content */
  moves: Array<{ from: string; to: string } & SyncFileEntry>
}

/**
 * The changes that turn one set of files into another, sorted by pathname. A
 * pathname that went away and a new one with the same content are a move, so
 * the file keeps its history and comments; only one to one, and by content
 * alone, so unrelated files with the same content pair up too. A rename onto an
 * existing pathname, or with new content, is not a move.
 */
function diffFileTrees(
  from: ReadonlyMap<string, SyncFileEntry>,
  to: ReadonlyMap<string, SyncFileEntry>
): SyncDelta {
  const removed = [...from.keys()].filter(pathname => !to.has(pathname)).sort()
  const added = [...to.keys()].filter(pathname => !from.has(pathname)).sort()
  const changed = [...to.keys()]
    .filter(
      pathname =>
        from.has(pathname) &&
        from.get(pathname)!.hash !== to.get(pathname)!.hash
    )
    .sort()

  const removedByHash = groupByHash(removed, from)
  const addedByHash = groupByHash(added, to)
  const movedFrom = new Map<string, string>()
  for (const [hash, sources] of removedByHash) {
    const targets = addedByHash.get(hash)
    if (sources.length === 1 && targets?.length === 1) {
      movedFrom.set(targets[0], sources[0])
    }
  }
  const moved = new Set(movedFrom.values())

  return {
    upserts: [...changed, ...added.filter(pathname => !movedFrom.has(pathname))]
      .sort()
      .map(pathname => ({ pathname, ...to.get(pathname)! })),
    removals: removed.filter(pathname => !moved.has(pathname)),
    moves: [...movedFrom]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([target, source]) => ({
        from: source,
        to: target,
        ...to.get(target)!,
      })),
  }
}

function groupByHash(
  pathnames: string[],
  entries: ReadonlyMap<string, SyncFileEntry>
): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const pathname of pathnames) {
    const { hash } = entries.get(pathname)!
    const group = groups.get(hash)
    if (group) {
      group.push(pathname)
    } else {
      groups.set(hash, [pathname])
    }
  }
  return groups
}

export { diffFileTrees }
