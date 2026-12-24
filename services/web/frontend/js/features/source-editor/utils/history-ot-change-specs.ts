import { ChangeSpec } from '@codemirror/state'
import {
  InsertOp,
  Range,
  RemoveOp,
  RetainOp,
  StringFileData,
  TextOperation,
  TrackingProps,
} from '@overleaf/editor-core'
import { TrackedDeletes } from './tracked-deletes'

/**
 * The CodeMirror changes that apply `operation`, positioned in `base`'s text as
 * the editor shows it, with tracked deletions hidden.
 */
export const changeSpecsForTextOperation = (
  operation: TextOperation,
  base: StringFileData
): ChangeSpec[] => {
  const trackedChanges = base.getTrackedChanges()
  const trackedDeletes = new TrackedDeletes(trackedChanges)
  const specs: ChangeSpec[] = []

  const hide = (from: number, length: number) => {
    const visibleFrom = trackedDeletes.toCodeMirror(from)
    const visibleTo = trackedDeletes.toCodeMirror(from + length)
    // already-hidden text has no visible extent
    if (visibleFrom < visibleTo) {
      specs.push({ from: visibleFrom, to: visibleTo })
    }
  }

  let cursor = 0
  for (const op of operation.ops) {
    if (op instanceof InsertOp) {
      // text inserted as already deleted is not shown
      if (op.tracking?.type !== 'delete') {
        specs.push({
          from: trackedDeletes.toCodeMirror(cursor),
          insert: op.insertion,
        })
      }
    } else if (op instanceof RemoveOp) {
      hide(cursor, op.length)
      cursor += op.length
    } else if (op instanceof RetainOp) {
      if (op.tracking instanceof TrackingProps) {
        if (op.tracking.type === 'delete') {
          hide(cursor, op.length)
        }
      } else if (op.tracking != null) {
        // clearing tracking shows tracked-deleted text again
        for (const part of trackedChanges.intersectRange(
          new Range(cursor, op.length)
        )) {
          if (part.tracking.type === 'delete') {
            specs.push({
              from: trackedDeletes.toCodeMirror(part.range.start),
              insert: base.getContent().slice(part.range.start, part.range.end),
            })
          }
        }
      }
      cursor += op.length
    }
  }

  return specs
}
