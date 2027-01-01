import type { CommentResolvedState } from '@overleaf/editor-core'
import {
  createContext,
  FC,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import {
  Change,
  CommentOperation,
  EditOperation,
} from '../../../../../types/change'
import { rejectChanges } from '@/features/source-editor/extensions/changes/reject-changes'
import { useCodeMirrorViewContext } from '@/features/source-editor/components/codemirror-context'
import { postJSON } from '@/infrastructure/fetch-json'
import { useIdeReactContext } from '@/features/ide-react/context/ide-react-context'
import { useConnectionContext } from '@/features/ide-react/context/connection-context'
import useSocketListener from '@/features/ide-react/hooks/use-socket-listener'
import { throttle } from 'lodash'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { Range, TrackedChangeReference } from '@overleaf/editor-core'
import { buildRangesFromSnapshot } from '@/features/review-panel/utils/snapshot-ranges'
import {
  acceptTrackedChanges,
  rejectTrackedChanges,
} from '@/features/review-panel/utils/history-ot-tracked-change-actions'
import { useEditorAnalytics } from '@/shared/hooks/use-editor-analytics'
import { useReviewPanelViewContext } from './review-panel-view-context'

export type TrackedChangeEntry = Change<EditOperation> & {
  snapshotReference?: TrackedChangeReference
}

export type Ranges = {
  docId: string
  changes: TrackedChangeEntry[]
  comments: Array<
    Change<CommentOperation> & {
      snapshotRange?: Range
      resolved?: CommentResolvedState
    }
  >
}

export const RangesContext = createContext<Ranges | undefined>(undefined)

type RangesActions = {
  acceptChanges: (...changes: TrackedChangeEntry[]) => Promise<void>
  rejectChanges: (...changes: TrackedChangeEntry[]) => Promise<void>
}

const buildRanges = (currentDocument: DocumentContainer | null) => {
  const ranges = currentDocument?.ranges

  if (!ranges) {
    return undefined
  }

  const dirtyState = ranges.getDirtyState()
  ranges.resetDirtyState()

  const changed = {
    changes: new Set([
      ...Object.keys(dirtyState.change.added),
      ...Object.keys(dirtyState.change.moved),
      ...Object.keys(dirtyState.change.removed),
    ]),
    comments: new Set([
      ...Object.keys(dirtyState.comment.added),
      ...Object.keys(dirtyState.comment.moved),
      ...Object.keys(dirtyState.comment.removed),
    ]),
  }

  return {
    changes:
      changed.changes.size > 0
        ? ranges.changes.map(change =>
            changed.changes.has(change.id) ? { ...change } : change
          )
        : ranges.changes,
    comments:
      changed.comments.size > 0
        ? ranges.comments.map(comment =>
            changed.comments.has(comment.id) ? { ...comment } : comment
          )
        : ranges.comments,
    docId: currentDocument.doc_id,
  }
}

const buildRangesFromHistoryOT = (currentDocument: DocumentContainer) => {
  return buildRangesFromSnapshot(
    currentDocument.historyOTShareDoc.snapshot,
    currentDocument.doc_id
  )
}

const buildCurrentRanges = (currentDocument: DocumentContainer | null) => {
  if (currentDocument?.isHistoryOT()) {
    return buildRangesFromHistoryOT(currentDocument)
  }
  return buildRanges(currentDocument)
}

export const RangesActionsContext = createContext<RangesActions | undefined>(
  undefined
)

export const RangesProvider: FC<React.PropsWithChildren> = ({ children }) => {
  const view = useCodeMirrorViewContext()
  const { projectId } = useIdeReactContext()
  const { currentDocument } = useEditorOpenDocContext()
  const { socket } = useConnectionContext()
  const { sendEvent } = useEditorAnalytics()
  const [ranges, setRanges] = useState<Ranges | undefined>(() =>
    buildCurrentRanges(currentDocument)
  )
  const reviewPanelView = useReviewPanelViewContext()

  // rebuild the ranges when the current doc changes
  useEffect(() => {
    if (currentDocument) {
      setRanges(buildCurrentRanges(currentDocument))
    }
  }, [currentDocument])

  useEffect(() => {
    if (currentDocument && currentDocument.isHistoryOT()) {
      const listener = throttle(
        () => {
          window.setTimeout(() => {
            setRanges(buildRangesFromHistoryOT(currentDocument))
          })
        },
        500,
        { leading: true, trailing: true }
      )

      currentDocument.on('ranges:dirty.ot', listener)

      return () => {
        currentDocument.off('ranges:dirty.ot')
      }
    }
  }, [currentDocument])

  useEffect(() => {
    if (currentDocument && !currentDocument.isHistoryOT()) {
      const listener = throttle(
        () => {
          window.setTimeout(() => {
            setRanges(buildRanges(currentDocument))
          })
        },
        500,
        { leading: true, trailing: true }
      )

      // currentDocument.on('ranges:clear.cm6', listener)
      currentDocument.on('ranges:redraw.cm6', listener)
      currentDocument.on('ranges:dirty.cm6', listener)

      return () => {
        // currentDocument.off('ranges:clear.cm6')
        currentDocument.off('ranges:redraw.cm6')
        currentDocument.off('ranges:dirty.cm6')
      }
    }
  }, [currentDocument])

  useSocketListener(
    socket,
    'accept-changes',
    useCallback(
      (docId: string, entryIds: string[]) => {
        if (currentDocument?.ranges) {
          if (docId === currentDocument.doc_id) {
            currentDocument.ranges.removeChangeIds(entryIds)
            setRanges(buildRanges(currentDocument))
          }
        }
      },
      [currentDocument]
    )
  )

  const actions = useMemo(() => {
    if (!currentDocument) {
      return
    }

    if (currentDocument.isHistoryOT()) {
      const shareDoc = currentDocument.historyOTShareDoc

      return {
        async acceptChanges(...changes) {
          const count = acceptTrackedChanges(view, shareDoc, changes)
          if (count > 0) {
            sendEvent('rp-changes-accepted', {
              count,
              view: reviewPanelView,
            })
          }
        },
        async rejectChanges(...changes) {
          const count = rejectTrackedChanges(view, shareDoc, changes)
          if (count > 0) {
            sendEvent('rp-changes-rejected', {
              count,
              view: reviewPanelView,
            })
          }
        },
      } satisfies RangesActions
    } else {
      return {
        async acceptChanges(...changes) {
          if (currentDocument.ranges) {
            const ids = changes.map(change => change.id)
            const url = `/project/${projectId}/doc/${currentDocument.doc_id}/changes/accept`
            await postJSON(url, { body: { change_ids: ids } })
            currentDocument.ranges.removeChangeIds(ids)
            setRanges(buildRanges(currentDocument))
            sendEvent('rp-changes-accepted', {
              count: ids.length,
              view: reviewPanelView,
            })
          }
        },
        async rejectChanges(...changes) {
          if (currentDocument.ranges) {
            const ids = changes.map(change => change.id)
            view.dispatch(
              rejectChanges(view.state, currentDocument.ranges, ids)
            )
            sendEvent('rp-changes-rejected', {
              count: ids.length,
              view: reviewPanelView,
            })
          }
        },
      } satisfies RangesActions
    }
  }, [currentDocument, projectId, view, sendEvent, reviewPanelView])

  if (!actions) {
    return null
  }

  return (
    <RangesActionsContext.Provider value={actions}>
      <RangesContext.Provider value={ranges}>{children}</RangesContext.Provider>
    </RangesActionsContext.Provider>
  )
}

export const useRangesContext = () => {
  return useContext(RangesContext)
}

export const useRangesActionsContext = () => {
  const context = useContext(RangesActionsContext)
  if (!context) {
    throw new Error(
      'useRangesActionsContext is only available inside RangesProvider'
    )
  }
  return context
}
