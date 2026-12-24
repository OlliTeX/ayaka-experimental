import ClearTrackingProps from '../file_data/clear_tracking_props.ts'
import TextOperation from './text_operation.ts'
import type StringFileData from '../file_data/string_file_data.ts'
import type TrackedChange from '../file_data/tracked_change.ts'
import type TrackingProps from '../file_data/tracking_props.ts'
import type Range from '../range.ts'

/**
 * A tracked change as the caller last saw it
 */
export type TrackedChangeReference = {
  tracking: TrackingProps
  range: Range
  text: string
  /**
   * no other tracked change had the same tracking and text when this
   * reference was made
   */
  identifiableByText: boolean
}

/**
 * Gives an id to each tracked change of one file. Call it once per change, in
 * the order of `asSorted()`. Email links use these ids to select a change in
 * the editor.
 *
 * Pieces of one edit split by another change share their tracking (type,
 * user, timestamp); numbering them keeps ids unique without positions, which
 * move as you type. Ids are not stable when a change later splits or merges.
 */
export function createTrackedChangeIdGenerator(): (
  tracking: TrackingProps
) => string {
  const countsByTracking = new Map<string, number>()
  return tracking => {
    const trackingKey = `${tracking.type}-${tracking.userId}-${tracking.ts.getTime()}`
    const index = countsByTracking.get(trackingKey) ?? 0
    countsByTracking.set(trackingKey, index + 1)
    return `change-${trackingKey}-${index}`
  }
}

/**
 * Find the tracked changes that `references` point at, one per reference, in
 * order.
 *
 * Changes made in one operation share their tracking, so the text tells them
 * apart, even after edits have moved them. If two of them also had the same
 * text, only `range` can. Anything ambiguous gives null rather than a change
 * the caller didn't mean.
 */
export function findTrackedChanges(
  file: StringFileData,
  references: TrackedChangeReference[]
): (TrackedChange | null)[] {
  const changesByTrackingAndText = groupChangesByTrackingAndText(file)
  return references.map(({ tracking, range, text, identifiableByText }) => {
    const matches =
      changesByTrackingAndText.get(trackingAndTextKey(tracking, text)) ?? []
    if (matches.length === 1 && identifiableByText) {
      return matches[0]
    }
    return matches.find(change => change.range.equals(range)) ?? null
  })
}

/**
 * A {@link TrackedChangeReference} for every tracked change in `file`, in the
 * order of `file.getTrackedChanges().asSorted()`, so `findTrackedChanges` can
 * find them again after later edits.
 */
export function getTrackedChangeReferences(
  file: StringFileData
): TrackedChangeReference[] {
  const content = file.getContent()
  const changesByTrackingAndText = groupChangesByTrackingAndText(file)
  return file
    .getTrackedChanges()
    .asSorted()
    .map(change => {
      const text = content.slice(change.range.start, change.range.end)
      const group = changesByTrackingAndText.get(
        trackingAndTextKey(change.tracking, text)
      )
      return {
        tracking: change.tracking,
        range: change.range,
        text,
        identifiableByText: group?.length === 1,
      }
    })
}

function groupChangesByTrackingAndText(
  file: StringFileData
): Map<string, TrackedChange[]> {
  const content = file.getContent()
  const changesByTrackingAndText = new Map<string, TrackedChange[]>()
  for (const change of file.getTrackedChanges().asSorted()) {
    const text = content.slice(change.range.start, change.range.end)
    const key = trackingAndTextKey(change.tracking, text)
    const group = changesByTrackingAndText.get(key)
    if (group) {
      group.push(change)
    } else {
      changesByTrackingAndText.set(key, [change])
    }
  }
  return changesByTrackingAndText
}

function trackingAndTextKey(tracking: TrackingProps, text: string) {
  return JSON.stringify([tracking.toRaw(), text])
}

/**
 * Build the operation that accepts the given tracked changes: insertions keep
 * their text and lose their tracking, deletions have their text removed.
 *
 * The changes must be tracked changes of `file`.
 */
export function buildAcceptOperation(
  file: StringFileData,
  changes: TrackedChange[]
): TextOperation {
  return buildOperation(
    file,
    changes,
    change => change.tracking.type === 'delete'
  )
}

/**
 * Build the operation that rejects the given tracked changes: insertions have
 * their text removed, deletions keep their text and lose their tracking.
 */
export function buildRejectOperation(
  file: StringFileData,
  changes: TrackedChange[]
): TextOperation {
  return buildOperation(
    file,
    changes,
    change => change.tracking.type === 'insert'
  )
}

/**
 * @param removesText - true for changes whose text is removed from the
 *        document; the others keep their text and only lose their tracking
 */
function buildOperation(
  file: StringFileData,
  changes: TrackedChange[],
  removesText: (change: TrackedChange) => boolean
): TextOperation {
  const length = file.getStringLength()
  const sorted = [...changes].sort((a, b) => a.range.start - b.range.start)
  const operation = new TextOperation()
  let cursor = 0
  for (const change of sorted) {
    if (change.range.start < cursor) {
      throw new Error('Tracked changes must not overlap')
    }
    if (change.range.end > length) {
      throw new Error('Tracked change is outside the file')
    }
    operation.retain(change.range.start - cursor)
    if (removesText(change)) {
      operation.remove(change.range.length)
    } else {
      operation.retain(change.range.length, {
        tracking: new ClearTrackingProps(),
      })
    }
    cursor = change.range.end
  }
  operation.retain(length - cursor)
  return operation
}
