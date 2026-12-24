import File from './file.ts'
import Operation from './operation/index.ts'
import StringFileData from './file_data/string_file_data.ts'
import { computeDiffs } from './compute_diffs.ts'
import {
  diffsToTextOperation,
  ADDED,
  REMOVED,
  UNCHANGED,
} from './diff_as_text_operation.ts'

/**
 * The review panel shows a replacement as "Changed" only when the tracked
 * insert comes before the tracked delete it replaces
 * (services/web/frontend/js/features/review-panel/utils/can-aggregate.ts)
 */
function insertsFirst(diffs: [number, string][]): [number, string][] {
  const out: [number, string][] = []
  for (let i = 0; i < diffs.length; i++) {
    const next = diffs[i + 1]
    if (diffs[i][0] === REMOVED && next?.[0] === ADDED) {
      out.push(next, diffs[i])
      i++
    } else {
      out.push(diffs[i])
    }
  }
  return out
}

/**
 * Build the operations that replace each range [start, end) of a pathname with
 * its text, in a single operation. An empty range inserts, empty text deletes.
 *
 * start and end are offsets into the file's content with tracked deletes
 * filtered out, `file.getContent({ filterTrackedDeletes: true })`, which is
 * what a reader of the file sees. The tracked deletes are kept as they are.
 * All offsets refer to the file as it is before any edit is applied. The edits
 * must be ordered and must not overlap.
 *
 * @throws {File.NotEditableError} if the file is not editable
 * @throws {RangeError} if the edits are unordered, overlap or are not within
 *         the file
 */
function buildReplaceRangeOperations({
  file,
  pathname,
  edits,
  tracking,
}: {
  file: File
  pathname: string
  edits: { start: number; end: number; text: string }[]
  /** record the insert and the delete as tracked changes, except inside an
   * existing tracked insert, where the removal stays a regular delete */
  tracking?: { userId: string; ts: Date }
}): { operations: Operation[]; status: 'applied' | 'noop' } {
  const data = file.data
  if (!file.isEditable() || !(data instanceof StringFileData)) {
    throw new File.NotEditableError()
  }
  const content = data.getContent({ filterTrackedDeletes: true })

  let prev = 0
  for (const { start, end } of edits) {
    if (!(prev <= start && start <= end && end <= content.length)) {
      throw new RangeError(
        'edits must be ordered, non-overlapping and within the file'
      )
    }
    prev = end
  }

  if (edits.every(e => e.start === e.end && e.text === '')) {
    return { operations: [], status: 'noop' }
  }

  const diffs: [number, string][] = []
  let prevEnd = 0
  for (const { start, end, text } of edits) {
    if (start > prevEnd) diffs.push([UNCHANGED, content.slice(prevEnd, start)])
    diffs.push(...insertsFirst(computeDiffs(content.slice(start, end), text)))
    prevEnd = end
  }
  if (prevEnd < content.length) {
    diffs.push([UNCHANGED, content.slice(prevEnd)])
  }

  return {
    operations: [
      Operation.editFile(
        pathname,
        diffsToTextOperation(data, diffs, { tracking })
      ),
    ],
    status: 'applied',
  }
}

export { buildReplaceRangeOperations }
