import { TrackedDeletes } from '@/features/source-editor/utils/tracked-deletes'
import { UserId } from '../../../../../types/user'
import { ThreadId } from '../../../../../types/review-panel/review-panel'
import { Ranges } from '@/features/review-panel/context/ranges-context'
import {
  createTrackedChangeIdGenerator,
  getTrackedChangeReferences,
  Snapshot,
  StringFileData,
} from '@overleaf/editor-core'
import { ProjectSnapshot } from '@/infrastructure/project-snapshot'

export const buildProjectRangesFromSnapshot = (
  projectSnapshot: ProjectSnapshot
) => {
  const projectRanges = new Map()
  for (const [path, file] of projectSnapshot.getDocs().entries()) {
    const ranges = buildRangesFromSnapshot(file.data as StringFileData, path)
    projectRanges.set(path, ranges)
  }
  return projectRanges
}

/**
 * The ranges of every doc in the snapshot the editor is working on.
 *
 * A doc whose content has not been fetched (only a hash and length) and a
 * binary file have none to read, and are left out. The caller recomputes as
 * content arrives.
 */
export const buildProjectRangesFromLiveSnapshot = (snapshot: Snapshot) => {
  const projectRanges = new Map()
  for (const path of snapshot.getFilePathnames()) {
    const data = snapshot.getFile(path)?.data
    if (data instanceof StringFileData) {
      projectRanges.set(path, buildRangesFromSnapshot(data, path))
    }
  }
  return projectRanges
}

export const buildRangesFromSnapshot = (
  snapshot: StringFileData,
  docId: string
) => {
  const comments = snapshot.getComments()
  const trackedChanges = snapshot.getTrackedChanges()
  const visibleContent = snapshot.getContent({ filterTrackedDeletes: true })

  const trackedDeletes = new TrackedDeletes(trackedChanges)

  const ranges: Ranges = {
    docId,
    changes: [], // TODO: trackedChanges, once React components are updated
    comments: [], // TODO: comments, once React components are updated
  }

  const getChangeId = createTrackedChangeIdGenerator()

  for (const snapshotReference of getTrackedChangeReferences(snapshot)) {
    const { range, tracking, text } = snapshotReference
    const pos = trackedDeletes.toCodeMirror(range.pos)
    const id = getChangeId(tracking)

    const metadata = {
      user_id: tracking.userId as UserId,
      ts: tracking.ts,
    }

    const op =
      tracking.type === 'insert' ? { p: pos, i: text } : { p: pos, d: text }
    ranges.changes.push({
      id,
      metadata,
      op,
      snapshotReference,
    })
  }

  const seenComments = new Set<string>()
  for (const comment of comments) {
    if (!seenComments.has(comment.id)) {
      seenComments.add(comment.id)

      const range = comment.ranges[0] // show the comment next to the first range
      if (!range) {
        // detached comment (commented text deleted) has no range to anchor to
        continue
      }
      // slice from visible content, not the raw snapshot (still has tracked-deletes)
      const pos = trackedDeletes.toCodeMirror(range.pos)
      const end = trackedDeletes.toCodeMirror(range.end)
      const text = visibleContent.substring(pos, end)

      ranges.comments.push({
        id: comment.id,
        op: {
          p: pos,
          c: text,
          t: comment.id as ThreadId,
        },
        snapshotRange: range,
        resolved: comment.resolved,
      })
    }
  }

  return ranges
}
