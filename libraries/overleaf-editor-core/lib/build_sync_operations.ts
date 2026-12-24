import File from './file.ts'
import Operation from './operation/index.ts'
import EditFileOperation from './operation/edit_file_operation.ts'
import Snapshot from './snapshot.ts'
import type Blob from './blob.ts'
import type { Diff } from './diff_match_patch.ts'
import {
  addOperation,
  assemble,
  buildPathOperations,
  restoredMetadata,
} from './build_path_operations.ts'
import type { PathOperations } from './build_path_operations.ts'
import { ChangeBodyBudget } from './fit_change_body.ts'
import { importedFileMetadata } from './file_metadata.ts'
import { computeDiffs } from './compute_diffs.ts'
import { diffsToTextOperation } from './diff_as_text_operation.ts'
import { chooseRootDoc } from './root_doc.ts'
import {
  SyncPathConflictError,
  SyncTooLargeError,
  SyncTooManyFilesError,
} from './errors.ts'
import type {
  FileMetadata,
  ReadWriteBlobStore,
  RootDocCandidate,
} from './types.ts'

const SYNC_CONCURRENCY = 5

const DIFF_INSERT = 1

/** `blob` is already in history: a doc where it has a string length. */
export type SyncUpsert = { pathname: string; blob: Blob }

/** A rename, possibly with an edit on top. */
export type SyncMove = { from: string; to: string; blob: Blob }

export type SyncPathnames = {
  upserts: ReadonlyArray<{ pathname: string }>
  removals: string[]
  moves: ReadonlyArray<{ from: string; to: string }>
}

type Target = {
  pathname: string
  blob: Blob
  liveFile: File | null | undefined
}

type Planned = Target & { metadata: FileMetadata }

type Entry = PathOperations & {
  liveFile: File | null | undefined
  metadata: FileMetadata
  /** whether the live doc it edits has comments or tracked changes */
  hasRanges: boolean
}

/**
 * Bring a project from what history holds to what an outside source says it
 * should hold, as one change. A doc is edited in place, so its comments survive
 * and an open client follows; no tracked change is written. Anything else is
 * replaced by hash, as are doc edits where the change would not fit in
 * `maxBytes`. A move keeps its file where it can. Each pathname is the target
 * of at most one upsert or move.
 *
 * @param opts.rootDocCandidates where given and the result has no root doc, one
 *   is chosen in the same change
 * @param opts.diff computes a diff, e.g. on a worker thread; inline by default
 * @throws {SyncPathConflictError} the result puts a file and a folder at one
 *   pathname
 * @throws {SyncTooManyFilesError} the result is past `maxFiles` and bigger than
 *   the project was
 * @throws {SyncTooLargeError} the change won't fit in `maxBytes` even by hash
 */
async function buildSyncOperations({
  head,
  upserts,
  removals,
  moves,
  rootDocCandidates,
  maxBytes,
  maxFiles,
  importedAt,
  blobStore,
  diff = computeDiffs,
}: {
  /** the project as history holds it now */
  head: Snapshot
  upserts: SyncUpsert[]
  /** pathnames to remove; ones history doesn't hold are skipped */
  removals: string[]
  moves: SyncMove[]
  rootDocCandidates?: RootDocCandidate[]
  maxBytes: number
  maxFiles: number
  /** when the binary files it writes were imported */
  importedAt: Date
  blobStore: ReadWriteBlobStore
  diff?: (before: string, after: string) => Diff[] | Promise<Diff[]>
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  const { removed, moveOperations, vacated, movedTo, result } = planPathnames(
    head,
    { upserts, removals, moves },
    maxFiles
  )
  const fixed: Operation[] = [
    ...[...removed].map(pathname => Operation.removeFile(pathname)),
    ...moveOperations,
  ]

  const liveAt = (pathname: string) => {
    const from = movedTo.get(pathname)
    if (from != null) return head.getFile(from)
    if (removed.has(pathname) || vacated.has(pathname)) return null
    return head.getFile(pathname)
  }
  const targets: Target[] = [
    ...upserts.map(({ pathname, blob }) => ({
      pathname,
      blob,
      liveFile: liveAt(pathname),
    })),
    ...moves.map(({ to, blob }) => ({
      pathname: to,
      blob,
      liveFile: liveAt(to),
    })),
  ]

  // Metadata needs no doc read, so the root doc choice can count against the
  // budget from the start.
  const planned: Planned[] = targets.map(target => {
    const targetFile = File.createLazyFromBlobs(target.blob)
    let metadata
    if (targetFile.isEditable()) {
      metadata = restoredMetadata(targetFile, target.liveFile, 'liveFlagsOnly')
    } else if (target.liveFile?.getHash() === target.blob.getHash()) {
      // Unchanged bytes keep their metadata, so they come out as no change.
      metadata = target.liveFile.getMetadata()
    } else {
      metadata = importedFileMetadata(importedAt)
    }
    return { ...target, metadata }
  })

  // Goes after every other operation: it sets metadata on files they write.
  const rootDocOperations = rootDocCandidates
    ? (chooseRootDoc(resultShape(head, result, planned), rootDocCandidates)
        ?.operations ?? [])
    : []

  const budget = new ChangeBodyBudget([...fixed, ...rootDocOperations], {
    maxBytes,
    downgrade: async entry => {
      const { pathname, metadata } = entry as Entry
      return {
        before: [Operation.removeFile(pathname)],
        after: [
          await addOperation(
            pathname,
            await withEditsApplied(entry as Entry, blobStore),
            metadata,
            blobStore
          ),
        ],
      }
    },
    // A doc with no ranges is cheaper to replace, so those go first.
    rank: entry => ((entry as Entry).hasRanges ? 1 : 0),
  })

  // Weighed as each is built, so an edit past the budget is traded at once.
  const built: Entry[] = await buildInOrder(
    planned,
    SYNC_CONCURRENCY,
    async ({ pathname, blob, liveFile, metadata }) => {
      let hasRanges = false
      const { before, after } = await buildPathOperations(pathname, {
        liveFile,
        targetFile: File.createLazyFromBlobs(blob),
        metadata,
        edit: async (live, wanted) => {
          hasRanges =
            live.getComments().length > 0 || live.getTrackedChanges().length > 0
          const diffs = await diff(
            live.getContent({ filterTrackedDeletes: true }),
            wanted.getContent()
          )
          const operation = diffsToTextOperation(live, detached(diffs))
          return operation.isNoop() ? [] : [operation]
        },
        blobStore,
      })
      return { pathname, before, after, liveFile, metadata, hasRanges }
    },
    entry => budget.take(entry)
  )
  if (!budget.fits()) {
    throw new SyncTooLargeError('sync does not fit in one change', {
      maxBytes,
      files: built.length,
    })
  }

  const operations = [...assemble(fixed, built), ...rootDocOperations]
  return { operations, status: operations.length > 0 ? 'applied' : 'noop' }
}

/**
 * The checks {@link buildSyncOperations} makes on the file tree a sync leaves,
 * which read no file, so a caller can make them before reading any.
 *
 * @throws {SyncPathConflictError} the result puts a file and a folder at one
 *   pathname
 * @throws {SyncTooManyFilesError} the result is past `maxFiles` and bigger than
 *   the project was
 */
function checkSyncFileTree(
  head: Snapshot,
  delta: SyncPathnames,
  maxFiles: number
): void {
  planPathnames(head, delta, maxFiles)
}

function planPathnames(
  head: Snapshot,
  { upserts, removals, moves }: SyncPathnames,
  maxFiles: number
) {
  const removed = new Set(
    removals.filter(pathname => head.getFile(pathname) != null)
  )
  const { moveOperations, vacated, movedTo } = planMoves(head, moves, removed)
  const result = resultTree(head, removed, vacated, [
    ...upserts.map(({ pathname }) => pathname),
    ...moves.map(({ to }) => to),
  ])
  checkPathConflicts(result)
  checkFileCount(head, result, maxFiles)
  return { removed, moveOperations, vacated, movedTo, result }
}

/**
 * Which moves keep their file, and in what order. A move waits while another
 * move's source is in its way, so a chain runs from its end; moves left waiting
 * on each other form a cycle and fall back to removing their source.
 */
function planMoves(
  head: Snapshot,
  moves: SyncPathnames['moves'],
  removed: Set<string>
): {
  moveOperations: Operation[]
  /** pathnames whose file moves away or is removed in place of moving */
  vacated: Set<string>
  /** move target -> source, for the moves that keep their file */
  movedTo: Map<string, string>
} {
  const present = moves.filter(
    ({ from, to }) =>
      from !== to && head.getFile(from) != null && !removed.has(from)
  )
  const vacated = new Set(present.map(({ from }) => from))
  const isTaken = (pathname: string) =>
    head.getFile(pathname) != null &&
    !removed.has(pathname) &&
    !vacated.has(pathname)

  const moveOperations: Operation[] = []
  const fallback: string[] = []
  const pending = new Map<string, string>()
  for (const { from, to } of present) {
    if (isTaken(to)) {
      fallback.push(from)
    } else {
      pending.set(from, to)
    }
  }

  const isInTheWay = (source: string, target: string) =>
    source === target ||
    target.startsWith(`${source}/`) ||
    source.startsWith(`${target}/`)

  const movedTo = new Map<string, string>()
  let progress = true
  while (pending.size > 0 && progress) {
    progress = false
    for (const [from, to] of pending) {
      const blocked = [...pending.keys()].some(
        source => source !== from && isInTheWay(source, to)
      )
      if (blocked) continue
      moveOperations.push(Operation.moveFile(from, to))
      movedTo.set(to, from)
      pending.delete(from)
      progress = true
    }
  }
  fallback.push(...pending.keys())

  return {
    moveOperations: [
      ...fallback.map(from => Operation.removeFile(from)),
      ...moveOperations,
    ],
    vacated,
    movedTo,
  }
}

/** The pathnames the project holds once the sync is applied. */
function resultTree(
  head: Snapshot,
  removed: Set<string>,
  vacated: Set<string>,
  targets: string[]
): Set<string> {
  const result = new Set(
    head
      .getFilePathnames()
      .filter(pathname => !removed.has(pathname) && !vacated.has(pathname))
  )
  for (const pathname of targets) result.add(pathname)
  return result
}

function foldersOf(pathname: string): string[] {
  const parts = pathname.split('/')
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'))
}

function checkPathConflicts(result: Set<string>): void {
  for (const pathname of result) {
    for (const folder of foldersOf(pathname)) {
      if (result.has(folder)) {
        throw new SyncPathConflictError('a file and a folder share a path', {
          pathname: folder,
        })
      }
    }
  }
}

/**
 * Refuses a sync that takes the project past the cap or grows one already past
 * it; web still lets a project past the cap edit and remove files.
 */
function checkFileCount(
  head: Snapshot,
  result: Set<string>,
  maxFiles: number
): void {
  const count = countEntities(result)
  if (count <= maxFiles) return
  const countBefore = countEntities(head.getFilePathnames())
  if (count > countBefore) {
    throw new SyncTooManyFilesError('too many files in project', {
      count,
      countBefore,
      maxFiles,
    })
  }
}

/** Files and the folders they imply, as a project's entity limit counts them. */
function countEntities(pathnames: Iterable<string>): number {
  let files = 0
  const folders = new Set<string>()
  for (const pathname of pathnames) {
    files++
    for (const folder of foldersOf(pathname)) folders.add(folder)
  }
  return files + folders.size
}

/** The result's files with their metadata, all a root doc choice reads. */
function resultShape(
  head: Snapshot,
  result: Set<string>,
  planned: Planned[]
): Snapshot {
  const metadataAt = new Map<string, FileMetadata>()
  for (const pathname of result) {
    metadataAt.set(pathname, head.getFile(pathname)?.getMetadata() ?? {})
  }
  for (const { pathname, metadata } of planned) {
    metadataAt.set(pathname, metadata)
  }
  const shape = new Snapshot()
  for (const [pathname, metadata] of metadataAt) {
    shape.addFile(pathname, File.fromString('', metadata))
  }
  return shape
}

/**
 * The live doc with the entry's edits applied, so a doc replaced by hash keeps
 * its comments and tracked changes. On a copy, as the snapshot is reused if the
 * change is rebuilt.
 */
async function withEditsApplied(
  { liveFile, after }: Entry,
  blobStore: ReadWriteBlobStore
): Promise<File> {
  const file = (liveFile as File).clone()
  const data = await file.loadEager(blobStore)
  for (const operation of after) {
    if (operation instanceof EditFileOperation) {
      data.edit(operation.getOperation())
    }
  }
  return file
}

/**
 * Copies each inserted piece out of the doc: a slice keeps the whole doc in
 * memory, unseen by the budget. Through UTF-16, so a lone surrogate survives.
 */
function detached(diffs: Diff[]): Diff[] {
  return diffs.map(([type, text]) => [
    type,
    type === DIFF_INSERT
      ? Buffer.from(text, 'utf16le').toString('utf16le')
      : text,
  ])
}

/**
 * Builds `concurrency` items at a time and takes the results in order, starting
 * the next build once the oldest result is taken.
 */
async function buildInOrder<Item, Result>(
  items: Item[],
  concurrency: number,
  build: (item: Item) => Promise<Result>,
  take: (result: Result) => Promise<void>
): Promise<Result[]> {
  const results: Result[] = []
  const pending: Array<Promise<Result>> = []
  const takeOldest = async () => {
    const result = await pending.shift()!
    await take(result)
    results.push(result)
  }
  for (const item of items) {
    const building = build(item)
    // Awaited in its turn; a failure before then must not count as unhandled.
    building.catch(() => {})
    pending.push(building)
    if (pending.length >= concurrency) {
      await takeOldest()
    }
  }
  while (pending.length > 0) {
    await takeOldest()
  }
  return results
}

export { buildSyncOperations, checkSyncFileTree }
