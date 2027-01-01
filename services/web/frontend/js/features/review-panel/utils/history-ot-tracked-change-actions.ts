import {
  buildAcceptOperation,
  buildRejectOperation,
  findTrackedChanges,
  TrackedChange,
} from '@overleaf/editor-core'
import { HistoryOTShareDoc } from '../../../../../types/share-doc'
import {
  PanelOperationView,
  submitPanelOperation,
} from '@/features/source-editor/extensions/history-ot'
import type { TrackedChangeEntry } from '../context/ranges-context'

export const acceptTrackedChanges = (
  view: PanelOperationView,
  shareDoc: HistoryOTShareDoc,
  entries: TrackedChangeEntry[]
) => applyToTrackedChanges(view, shareDoc, entries, buildAcceptOperation)

export const rejectTrackedChanges = (
  view: PanelOperationView,
  shareDoc: HistoryOTShareDoc,
  entries: TrackedChangeEntry[]
) => applyToTrackedChanges(view, shareDoc, entries, buildRejectOperation)

/**
 * Entries carry the positions and text they were built with, which concurrent
 * edits may have moved, so each change is looked up in the current snapshot
 * first; entries that no longer resolve to one change are skipped.
 * Reject changes the editor text, so it enters the undo history and undoing it
 * is sent like any edit; accept changes no text and records nothing.
 *
 * @returns how many changes were applied, which is fewer than `entries` when
 *          some no longer resolve
 */
const applyToTrackedChanges = (
  view: PanelOperationView,
  shareDoc: HistoryOTShareDoc,
  entries: TrackedChangeEntry[],
  buildOperation: typeof buildAcceptOperation
) => {
  const { snapshot } = shareDoc
  const references = entries.flatMap(entry => entry.snapshotReference ?? [])
  const changes = new Set<TrackedChange>()
  for (const change of findTrackedChanges(snapshot, references)) {
    if (change != null) {
      changes.add(change)
    }
  }
  if (changes.size === 0) {
    return 0
  }
  submitPanelOperation(view, shareDoc, buildOperation(snapshot, [...changes]))
  return changes.size
}
