import {
  Decoration,
  DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view'
import {
  Annotation,
  ChangeSet,
  EditorState,
  Range as CmRange,
  RangeSet,
  StateEffect,
  StateField,
  Text,
  Transaction,
  TransactionSpec,
} from '@codemirror/state'
import {
  AddCommentOperation,
  CommentList,
  EditOperation,
  Range as OtRange,
  TextOperation,
  TextOperationBuilder,
  TrackedChangeList,
} from '@overleaf/editor-core'
import { DocumentContainer } from '@/features/ide-react/editor/document-container'
import { HistoryOTShareDoc } from '../../../../../types/share-doc'
import { invertedEffects } from '@codemirror/commands'
import {
  TrackedDeletes,
  trackedDeletesFromState,
} from '@/features/source-editor/utils/tracked-deletes'
import {
  CommentRangeValue,
  restoreDetachedCommentsEffect,
} from './changes/comments'
import { changeSpecsForTextOperation } from '@/features/source-editor/utils/history-ot-change-specs'
import getMeta from '@/utils/meta'

export const historyOT = (currentDoc: DocumentContainer) => {
  const trackedChanges =
    currentDoc.historyOTShareDoc.snapshot.getTrackedChanges() ??
    new TrackedChangeList([])
  const comments =
    currentDoc.historyOTShareDoc.snapshot.getComments() ?? new CommentList([])
  return [
    updateSender,
    restoreDetachedCommentsOnUndo,
    trackChangesUserIdState.init(() => currentDoc.track_changes_as),
    cutCommentsState,
    shareDocState.init(() => currentDoc?.doc?._doc ?? null),
    rangesState.init(() => ({
      trackedChanges,
      comments,
      decorations: buildRangesDecorations({ trackedChanges, comments }),
    })),
    trackedChangesTheme,
  ]
}

export const shareDocState = StateField.define<HistoryOTShareDoc | null>({
  create() {
    return null
  },

  update(value) {
    // this state is constant
    return value
  },
})

const trackedChangesTheme = EditorView.baseTheme({
  '.ol-cm-change-i, .ol-cm-change-highlight-i, .ol-cm-change-focus-i': {
    backgroundColor: 'rgba(44, 142, 48, 0.30)',
  },
  '&light .ol-cm-change-c, &light .ol-cm-change-highlight-c, &light .ol-cm-change-focus-c':
    {
      backgroundColor: 'rgba(243, 177, 17, 0.30)',
    },
  '&dark .ol-cm-change-c, &dark .ol-cm-change-highlight-c, &dark .ol-cm-change-focus-c':
    {
      backgroundColor: 'rgba(194, 93, 11, 0.15)',
    },
  '.ol-cm-change': {
    padding: 'var(--half-leading, 0) 0',
  },
  '.ol-cm-change-highlight': {
    padding: 'var(--half-leading, 0) 0',
  },
  '.ol-cm-change-focus': {
    padding: 'var(--half-leading, 0) 0',
  },
  '&light .ol-cm-change-d': {
    borderLeft: '2px dotted #c5060b',
    marginLeft: '-1px',
  },
  '&dark .ol-cm-change-d': {
    borderLeft: '2px dotted #c5060b',
    marginLeft: '-1px',
  },
  '&light .ol-cm-change-d-highlight': {
    borderLeft: '3px solid #c5060b',
    marginLeft: '-2px',
  },
  '&dark .ol-cm-change-d-highlight': {
    borderLeft: '3px solid #c5060b',
    marginLeft: '-2px',
  },
  '&light .ol-cm-change-d-focus': {
    borderLeft: '3px solid #B83A33',
    marginLeft: '-2px',
  },
  '&dark .ol-cm-change-d-focus': {
    borderLeft: '3px solid #B83A33',
    marginLeft: '-2px',
  },
})

export const rangesUpdatedEffect = StateEffect.define()

// The changes whose op has already been submitted to the share doc.
// Transaction filters can force re-runs of transaction extenders, so we
// annotate which changes we've already sent to the server to avoid
// double-sends.
const submittedOpAnnotation = Annotation.define<ChangeSet>()

const sameChanges = (a: ChangeSet, b: ChangeSet) => {
  if (a === b) {
    return true
  }
  if (a.length !== b.length || a.newLength !== b.newLength) {
    return false
  }
  const changesOf = (changes: ChangeSet) => {
    const list: [number, number, Text][] = []
    changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      list.push([fromA, toA, inserted])
    })
    return list
  }
  const listA = changesOf(a)
  const listB = changesOf(b)
  return (
    listA.length === listB.length &&
    listA.every(
      ([fromA, toA, inserted], i) =>
        fromA === listB[i][0] && toA === listB[i][1] && inserted.eq(listB[i][2])
    )
  )
}

const buildRangesDecorations = ({
  trackedChanges,
  comments,
}: {
  trackedChanges: TrackedChangeList
  comments: CommentList
}) => {
  if (trackedChanges.length === 0 && comments.length === 0) {
    return Decoration.none
  }

  const trackedDeletes = new TrackedDeletes(trackedChanges)

  const decorations = []
  for (const change of trackedChanges.asSorted()) {
    const from = trackedDeletes.toCodeMirror(change.range.pos)
    if (change.tracking.type === 'insert') {
      const to = trackedDeletes.toCodeMirror(change.range.end)
      if (from < to) {
        decorations.push(
          Decoration.mark({
            class: 'ol-cm-change ol-cm-change-i',
            tracking: change.tracking,
            rangeType: 'trackedChange',
            change,
          }).range(from, to)
        )
      }
    } else {
      decorations.push(
        Decoration.widget({
          widget: new ChangeDeletedWidget(),
          side: 1,
          rangeType: 'trackedChange',
          change,
        }).range(from)
      )
    }
  }

  for (const comment of comments) {
    if (!comment.resolved) {
      for (const range of comment.ranges) {
        const from = trackedDeletes.toCodeMirror(range.pos)
        const to = trackedDeletes.toCodeMirror(range.end)
        // a range hidden inside a tracked delete has no visible text to mark
        if (from < to) {
          decorations.push(
            Decoration.mark({
              class: 'ol-cm-change ol-cm-change-c',
              id: comment.id,
              rangeType: 'comment',
              comment,
            }).range(from, to)
          )
        }
      }
    }
  }

  return Decoration.set(decorations, true)
}

class ChangeDeletedWidget extends WidgetType {
  toDOM() {
    const widget = document.createElement('span')
    widget.classList.add('ol-cm-change')
    widget.classList.add('ol-cm-change-d')
    return widget
  }

  eq() {
    return true
  }
}

export const rangesState = StateField.define<{
  comments: CommentList
  trackedChanges: TrackedChangeList
  decorations: DecorationSet
}>({
  create() {
    const trackedChanges = new TrackedChangeList([])
    const comments = new CommentList([])
    const decorations = buildRangesDecorations({ trackedChanges, comments })
    return { trackedChanges, comments, decorations }
  },

  update(value, transaction) {
    const rangesUpdated = transaction.effects.some(effect =>
      effect.is(rangesUpdatedEffect)
    )
    if (!transaction.docChanged && !rangesUpdated) {
      return value
    }

    const shareDoc = transaction.state.field(shareDocState)!
    const { snapshot } = shareDoc
    const trackedChanges = snapshot.getTrackedChanges()
    const comments = snapshot.getComments()
    const decorations = buildRangesDecorations({ trackedChanges, comments })
    // a doc change's submitOp or remoteop has already told the review panel
    if (!transaction.docChanged) {
      shareDoc.emit('ranges:dirty')
    }
    return { trackedChanges, comments, decorations }
  },

  provide(field) {
    return EditorView.decorations.from(field, value => value.decorations)
  },
})

const setTrackChangesUserIdEffect = StateEffect.define<string | null>()

export const setTrackChangesUserId = (userId: string | null) => {
  return {
    effects: setTrackChangesUserIdEffect.of(userId),
  }
}

const trackChangesUserIdState = StateField.define<string | null>({
  create() {
    return null
  },

  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setTrackChangesUserIdEffect)) {
        value = effect.value
      }
    }
    return value
  },
})

type CutComment = { offset: number; text: string; id: string }
type CutSpan = { text: string; comments: CutComment[] }

const cutCommentsEffect = StateEffect.define<CutSpan[]>()

// Comments captured by the latest cut, to restore onto matching pasted text.
const cutCommentsState = StateField.define<CutSpan[]>({
  create() {
    return []
  },
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(cutCommentsEffect)) {
        return effect.value
      }
    }
    if (tr.isUserEvent('input.paste')) {
      return []
    }
    return value
  },
})

// Must run before submitOp, since it applies the op to the snapshot in place and
// empties the ranges that this reads
const findCutComments = (tr: Transaction): CutSpan[] => {
  const { comments, trackedChanges } = tr.startState.field(rangesState)
  const trackedDeletes = new TrackedDeletes(trackedChanges)
  const spans: CutSpan[] = []

  tr.changes.iterChanges((fromA, toA) => {
    const captured: CutComment[] = []
    for (const comment of comments) {
      for (const range of comment.ranges) {
        const from = trackedDeletes.toCodeMirror(range.pos)
        const to = trackedDeletes.toCodeMirror(range.end)
        // Capture only a comment wholly inside the cut span; from < to skips
        // already-detached comments, and a straddling comment stays detached.
        if (from < to && fromA <= from && to <= toA) {
          captured.push({
            offset: from - fromA,
            text: tr.startState.sliceDoc(from, to),
            id: comment.id,
          })
        }
      }
    }
    if (captured.length) {
      spans.push({
        text: tr.startState.sliceDoc(fromA, toA),
        comments: captured,
      })
    }
  })

  return spans
}

// Carries detached-comment data captured before submitOp mutates the snapshot.
const detachedCommentsBeforeMutationEffect =
  StateEffect.define<RangeSet<CommentRangeValue>>()

// Reads the pre-mutation capture and stores it as an inverted effect for undo.
const restoreDetachedCommentsOnUndo = invertedEffects.of(tr => {
  for (const effect of tr.effects) {
    if (effect.is(detachedCommentsBeforeMutationEffect)) {
      return [restoreDetachedCommentsEffect.of(effect.value)]
    }
  }
  return []
})

// Comments whose text `changes` removes entirely, as they sit in `state`. Must
// read `state` before submitOp: rangesState holds the snapshot's live lists.
const findDetachedHistoryOTComments = (
  state: EditorState,
  changes: ChangeSet
) => {
  const { comments, trackedChanges } = state.field(rangesState)
  const trackedDeletes = new TrackedDeletes(trackedChanges)
  const items: CmRange<CommentRangeValue>[] = []

  changes.iterChanges((fromA, toA) => {
    for (const comment of comments) {
      for (const range of comment.ranges) {
        const from = trackedDeletes.toCodeMirror(range.pos)
        const to = trackedDeletes.toCodeMirror(range.end)
        // Same wholly-inside-the-change capture rule as findCutComments.
        if (from < to && fromA <= from && to <= toA) {
          const content = state.sliceDoc(from, to)
          items.push(
            new CommentRangeValue(content, { id: comment.id }).range(from, to)
          )
        }
      }
    }
  })

  return RangeSet.of(items, true)
}

// Re-attach comments to text this transaction restores: cut comments onto
// matching pasted text, and comments recorded on deletion onto undone text.
// Ranges are expressed in the target document of the transaction's text op,
// so the AddCommentOperations must follow it in the same update.
const buildCommentRestoreOps = (
  tr: Transaction,
  shareDoc: HistoryOTShareDoc,
  insertions: { fromB: number; text: string; targetPos: number }[]
) => {
  const rangesByCommentId = new Map<string, OtRange[]>()

  if (tr.isUserEvent('input.paste')) {
    const cutSpans = tr.startState.field(cutCommentsState)
    for (const insertion of insertions) {
      const matched = cutSpans.find(span => span.text === insertion.text)
      if (!matched) {
        continue
      }
      // Re-adding by the same id moves the (now detached) comment here.
      for (const { offset, text, id } of matched.comments) {
        const ranges = rangesByCommentId.get(id) ?? []
        ranges.push(new OtRange(insertion.targetPos + offset, text.length))
        rangesByCommentId.set(id, ranges)
      }
    }
  }

  const snapshotComments = shareDoc.snapshot.getComments()
  for (const effect of tr.effects) {
    if (!effect.is(restoreDetachedCommentsEffect)) {
      continue
    }
    const cursor = effect.value.iter()
    while (cursor.value) {
      const { content, comment } = cursor.value
      const existing = snapshotComments.getComment(comment.id)
      // Only restore while the comment is still detached and the undo brought
      // the same text back.
      if (
        existing?.isEmpty() &&
        tr.newDoc.sliceString(cursor.from, cursor.from + content.length) ===
          content
      ) {
        const insertion = insertions.find(
          item =>
            item.fromB <= cursor.from &&
            cursor.from + content.length <= item.fromB + item.text.length
        )
        if (insertion) {
          const ranges = rangesByCommentId.get(comment.id) ?? []
          ranges.push(
            new OtRange(
              insertion.targetPos + (cursor.from - insertion.fromB),
              content.length
            )
          )
          rangesByCommentId.set(comment.id, ranges)
        }
      }
      cursor.next()
    }
  }

  // One op per id: AddCommentOperation replaces the comment entry, so a second
  // op for the same id would drop the first op's ranges, and the replacement
  // must carry the current resolved state and creator.
  return Array.from(rangesByCommentId, ([id, ranges]) => {
    const existing = snapshotComments.getComment(id)
    return new AddCommentOperation(
      id,
      ranges,
      existing?.resolved,
      existing?.createdBy
    )
  })
}

// Turn the transaction's changes into operations on the share doc.
const updateSender = EditorState.transactionExtender.of(tr => {
  if (!tr.docChanged || tr.annotation(Transaction.remote)) {
    return {}
  }

  const submittedChanges = tr.annotation(submittedOpAnnotation)
  if (submittedChanges) {
    if (!sameChanges(submittedChanges, tr.changes)) {
      tr.startState
        .field(shareDocState)
        ?.emit(
          'error',
          new Error('transaction changed after its op was submitted')
        )
    }
    return {}
  }

  // Capture comments BEFORE submitOp, reading after would see empty ranges.
  const cutEffect = tr.isUserEvent('delete.cut')
    ? cutCommentsEffect.of(findCutComments(tr))
    : undefined

  // Same for undo: capture before submitOp for restoreDetachedCommentsOnUndo.
  const detachedComments = findDetachedHistoryOTComments(
    tr.startState,
    tr.changes
  )

  const effects: StateEffect<any>[] = []

  const shareDoc = tr.startState.field(shareDocState)
  if (shareDoc != null) {
    const trackingUserId = tr.startState.field(trackChangesUserIdState)
    const trackedDeletes = trackedDeletesFromState(tr.startState)
    // submitOp is synchronous, so the snapshot is still the start document
    const builder = new TextOperationBuilder(shareDoc.snapshot, {
      trackingUserId,
      timestamp: new Date(),
    })
    const undo = tr.isUserEvent('undo')

    // Where each insertion lands in the built op's target document, for
    // placing restored comments in the same update.
    const insertions: { fromB: number; text: string; targetPos: number }[] = []
    tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
      // Each end maps to before a tracked delete there; the builder handles it
      const pos = trackedDeletes.toSnapshot(fromA)
      const end = trackedDeletes.toSnapshot(toA)
      const text = inserted.toString()
      const targetPos = builder.edit(pos, end - pos, text, { undo })
      if (targetPos != null) {
        insertions.push({ fromB, text, targetPos })
      }
    })

    const textOp = builder.finish()

    const maxDocLength = getMeta('ol-maxDocLength')
    if (maxDocLength && textOp.targetLength >= maxDocLength) {
      shareDoc.emit(
        'error',
        new Error('document length is greater than maxDocLength')
      )
      return {}
    }

    const ops: EditOperation[] = [textOp]
    for (const op of buildCommentRestoreOps(tr, shareDoc, insertions)) {
      ops.push(op)
    }
    shareDoc.submitOp(ops)
    // A transaction filter that read tr.state has already built rangesState
    // from the snapshot before this op; an effect makes CodeMirror build a new
    // transaction, so rangesState is computed again from the updated snapshot.
    effects.push(rangesUpdatedEffect.of(null))
  }

  if (cutEffect) {
    effects.push(cutEffect)
  }
  if (detachedComments.size) {
    effects.push(detachedCommentsBeforeMutationEffect.of(detachedComments))
  }

  return { effects, annotations: submittedOpAnnotation.of(tr.changes) }
})

export type PanelOperationView = {
  state: EditorState
  dispatch: (spec: TransactionSpec) => void
}

// Submit an op the review panel built and apply the same change to the editor
// text. Detached comments are captured before submitOp empties their ranges,
// so undoing the change can restore them; the annotation stops updateSender
// sending the op again.
export const submitPanelOperation = (
  view: PanelOperationView,
  shareDoc: HistoryOTShareDoc,
  operation: TextOperation
) => {
  const changes = ChangeSet.of(
    changeSpecsForTextOperation(operation, shareDoc.snapshot),
    view.state.doc.length
  )
  const detachedComments = findDetachedHistoryOTComments(view.state, changes)
  shareDoc.submitOp([operation])
  const effects: StateEffect<any>[] = [rangesUpdatedEffect.of(null)]
  if (detachedComments.size) {
    effects.push(detachedCommentsBeforeMutationEffect.of(detachedComments))
  }
  view.dispatch({
    changes,
    annotations: submittedOpAnnotation.of(changes),
    effects,
  })
}
