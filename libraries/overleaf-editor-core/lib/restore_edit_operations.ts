import _ from 'lodash'
import DMP from './diff_match_patch.ts'
import AddCommentOperation from './operation/add_comment_operation.ts'
import DeleteCommentOperation from './operation/delete_comment_operation.ts'
import SetCommentStateOperation from './operation/set_comment_state_operation.ts'
import TextOperation from './operation/text_operation.ts'
import ClearTrackingProps from './file_data/clear_tracking_props.ts'
import StringFileData from './file_data/string_file_data.ts'
import type Comment from './comment.ts'
import type Range from './range.ts'
import type TrackedChange from './file_data/tracked_change.ts'
import type TrackedChangeList from './file_data/tracked_change_list.ts'
import type EditOperation from './operation/edit_operation.ts'
import type { TrackingDirective } from './types.ts'
import {
  type CommentResolution,
  type CommentResolvedState,
  isLegacyResolved,
  isResolved,
} from './comment_resolution.ts'

const ADDED = 1
const REMOVED = -1

const dmp = new DMP()

// Do not attempt to produce a diff for more than 100ms
dmp.Diff_Timeout = 0.1

/**
 * Content is edited in place rather than replaced, so an open client follows
 * the change like any other edit; the returned operations are only correct in
 * order, since the comment ops address positions the text operation produces.
 *
 * @param live eagerly loaded, as history holds the file now
 * @param target eagerly loaded, as the file stood at the
 *        version being restored
 * @return empty where the two already agree
 */
function buildRestoreEditOperations(
  live: StringFileData,
  target: StringFileData,
  opts: {
    /** new ids for target comments whose id is still in use in the project */
    commentIdMap?: Map<string, string>
    /** target comment ids to leave out */
    dropCommentIds?: Set<string>
    /** written in place of the old-format `resolved: true` */
    legacyResolution?: CommentResolution
    /** who opened each target comment that records no creator */
    creators?: Map<string, string>
  } = {}
): EditOperation[] {
  const operations: EditOperation[] = []

  const textOperation = buildTextOperation(live, target)

  // Compare against the file as the text operation leaves it, so a comment the
  // edit already moved into place is not written again.
  const edited = StringFileData.fromRaw(live.toRaw())
  if (!textOperation.isNoop()) {
    operations.push(textOperation)
    edited.edit(textOperation)
  }

  operations.push(...buildCommentOperations(edited, target, opts))
  return operations
}

/**
 * The text operation that turns the live content into the target's, carrying
 * the target's tracked changes.
 */
function buildTextOperation(
  live: StringFileData,
  target: StringFileData
): TextOperation {
  const liveContent = live.getContent()
  const targetContent = target.getContent()

  if (
    liveContent === targetContent &&
    _.isEqual(sortedTrackedChanges(live), sortedTrackedChanges(target))
  ) {
    return new TextOperation()
  }

  const shape = buildShapeOperation(
    liveContent,
    targetContent,
    target.trackedChanges
  )

  if (live.trackedChanges.length === 0) {
    return shape
  }

  // Retaining the whole file with clear tracking drops its tracked changes;
  // composing restores the target's, because compose's retain/retain branch
  // prefers the second operation's tracking.
  return new TextOperation()
    .retain(liveContent.length, { tracking: new ClearTrackingProps() })
    .compose(shape)
}

/**
 * Diffs the full content including tracked deletes, since a tracked delete the
 * target has and live lacks must be inserted as a tracked delete to stay
 * invisible while the review panel still shows it.
 *
 * @param trackedChanges the target's
 */
function buildShapeOperation(
  before: string,
  after: string,
  trackedChanges: TrackedChangeList
): TextOperation {
  const diffs = dmp.diff_main(before, after)
  dmp.diff_cleanupSemantic(diffs)

  const sorted = sortedByStart(trackedChanges)
  const operation = new TextOperation()

  // Position in `after`, the coordinate space of the target's ranges. Removals
  // do not advance it, since removed text is not in `after`.
  let cursor = 0
  let index = 0

  for (const [type, text] of diffs) {
    if (type === REMOVED) {
      operation.remove(text.length)
      continue
    }

    let offset = 0
    while (offset < text.length) {
      while (
        index < sorted.length &&
        sorted[index].range.end <= cursor + offset
      ) {
        index++
      }
      const next = sorted[index]
      const covering = next != null && next.range.start <= cursor + offset

      // End the segment at the covering change's end or the next change's
      // start, whichever comes first.
      const boundary = Math.min(
        text.length,
        next == null
          ? text.length
          : (covering ? next.range.end : next.range.start) - cursor
      )
      const tracking: TrackingDirective | undefined = covering
        ? next.tracking
        : undefined

      if (type === ADDED) {
        operation.insert(text.slice(offset, boundary), { tracking })
      } else {
        operation.retain(boundary - offset, { tracking })
      }
      offset = boundary
    }
    cursor += text.length
  }

  return operation
}

/**
 * `AddCommentOperation` replaces the whole entry it names, so a moved comment
 *  needs just one operation.
 *
 * @param edited the file as the text operation leaves it
 */
function buildCommentOperations(
  edited: StringFileData,
  target: StringFileData,
  {
    commentIdMap,
    dropCommentIds,
    legacyResolution,
    creators,
  }: {
    commentIdMap?: Map<string, string>
    dropCommentIds?: Set<string>
    legacyResolution?: CommentResolution
    creators?: Map<string, string>
  } = {}
): EditOperation[] {
  const operations: EditOperation[] = []

  const wanted: Map<string, Comment> = new Map()
  for (const comment of target.getComments()) {
    if (dropCommentIds?.has(comment.id)) continue
    wanted.set(commentIdMap?.get(comment.id) ?? comment.id, comment)
  }

  for (const comment of edited.getComments()) {
    if (!wanted.has(comment.id)) {
      operations.push(new DeleteCommentOperation(comment.id))
    }
  }

  for (const [id, comment] of wanted) {
    const existing = edited.getComments().getComment(id)
    const createdBy =
      existing?.createdBy ?? comment.createdBy ?? creators?.get(comment.id)
    if (existing && commentsAgree(existing, comment)) {
      if (existing.createdBy === createdBy) {
        continue
      }
      operations.push(
        new AddCommentOperation(
          id,
          existing.ranges.slice(),
          existing.resolved,
          createdBy
        )
      )
    } else {
      operations.push(
        new AddCommentOperation(
          id,
          comment.ranges.slice(),
          restoredResolution(comment.resolved, legacyResolution),
          createdBy
        )
      )
    }
  }

  return operations
}

/**
 * Operations that replace each old-format `resolved: true` in the file with
 * `legacyResolution`; none when it is not given.
 */
function buildLegacyResolutionOperations(
  data: StringFileData,
  legacyResolution: CommentResolution | undefined
): EditOperation[] {
  if (legacyResolution == null) return []
  return data
    .getComments()
    .toArray()
    .filter(comment => isLegacyResolved(comment.resolved))
    .map(comment => new SetCommentStateOperation(comment.id, legacyResolution))
}

function restoredResolution(
  resolved: CommentResolvedState,
  legacyResolution: CommentResolution | undefined
): CommentResolvedState {
  if (legacyResolution != null && isLegacyResolved(resolved)) {
    return legacyResolution
  }
  return resolved
}

/**
 * Whether two comments cover the same text in the same state, disregarding
 * their ids: a re-keyed comment is the same comment under a new id. Who
 * resolved them, and when, doesn't count.
 */
function commentsAgree(a: Comment, b: Comment): boolean {
  return (
    isResolved(a.resolved) === isResolved(b.resolved) &&
    sameRanges(a.ranges, b.ranges)
  )
}

/**
 * Both sides are merged and sorted by Comment's own constructor, so equal
 * ranges are equal index by index.
 */
function sameRanges(a: ReadonlyArray<Range>, b: ReadonlyArray<Range>): boolean {
  return (
    a.length === b.length &&
    a.every(
      (range, i) => range.pos === b[i].pos && range.length === b[i].length
    )
  )
}

/**
 * A file's tracked changes in a form two files can be compared by.
 *
 * TrackedChangeList#asSorted is sorted only once the list has merged its
 * ranges, which a list read out of a ranges blob has not, so nothing may
 * assume the order a file arrives in.
 */
function sortedTrackedChanges(fileData: StringFileData): object[] {
  return sortedByStart(fileData.trackedChanges).map(change => change.toRaw())
}

function sortedByStart(trackedChanges: TrackedChangeList): TrackedChange[] {
  return [...trackedChanges.asSorted()].sort(
    (a, b) => a.range.start - b.range.start
  )
}

export {
  buildRestoreEditOperations,
  buildCommentOperations,
  buildLegacyResolutionOperations,
}
