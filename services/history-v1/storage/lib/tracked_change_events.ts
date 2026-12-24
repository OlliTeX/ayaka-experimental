import logger from '@overleaf/logger'
import metrics from '@overleaf/metrics'
import {
  AddFileOperation,
  EDITOR_ORIGIN_KIND,
  EditFileOperation,
  InsertOp,
  LazyStringFileData,
  MoveFileOperation,
  RemoveOp,
  RetainOp,
  TextOperation,
} from '@overleaf/editor-core'
import type { Change, File, Snapshot } from '@overleaf/editor-core'
import {
  buildSparseChangePreviews,
  type Change as TrackedChange,
  type SparseChangePreview,
} from '@overleaf/tracked-change-preview'
import type { BlobStore } from './blob_store/index.ts'
import assert from './assert.ts'

export type TrackedChangeActionType = 'accept' | 'reject'

export type ResolvedTrackedChange = {
  action: TrackedChangeActionType
  change: TrackedChange
}

export type WebTrackedChangeAction = {
  type: TrackedChangeActionType
  userId: string
  pathname: string
  changeContributors: string[]
  previews: SparseChangePreview[]
}

type Resolution = {
  start: number
  end: number
  kind: 'clear' | 'remove'
}

type ResolvedEdit = {
  pathname: string
  resolved: ResolvedTrackedChange[]
  lines: string[]
}

function resolvesTracking(operation: TextOperation): boolean {
  return operation.ops.some(
    op =>
      op instanceof RemoveOp ||
      (op instanceof RetainOp && op.tracking?.type === 'none')
  )
}

function addsTracking(operation: TextOperation): boolean {
  return operation.ops.some(
    op =>
      (op instanceof InsertOp || op instanceof RetainOp) &&
      op.tracking != null &&
      op.tracking.type !== 'none'
  )
}

function mayHaveTrackedChanges(
  file: File,
  operations: TextOperation[]
): boolean {
  if (!(file.data instanceof LazyStringFileData)) {
    return true
  }
  if (file.data.rangesHash) {
    return true
  }
  return [...file.data.getOperations(), ...operations].some(
    operation => operation instanceof TextOperation && addsTracking(operation)
  )
}

function resolutionRanges(operation: TextOperation): Resolution[] {
  const resolutions: Resolution[] = []
  let cursor = 0
  for (const op of operation.ops) {
    if (op instanceof InsertOp) {
      continue
    }
    if (op instanceof RetainOp) {
      if (op.tracking?.type === 'none') {
        resolutions.push({
          start: cursor,
          end: cursor + op.length,
          kind: 'clear',
        })
      }
      cursor += op.length
      continue
    }
    if (op instanceof RemoveOp) {
      resolutions.push({
        start: cursor,
        end: cursor + op.length,
        kind: 'remove',
      })
      cursor += op.length
    }
  }
  return resolutions
}

function actionFor(
  trackingType: 'insert' | 'delete',
  resolutionKind: 'clear' | 'remove'
): TrackedChangeActionType {
  if (trackingType === 'insert') {
    return resolutionKind === 'clear' ? 'accept' : 'reject'
  }
  return resolutionKind === 'clear' ? 'reject' : 'accept'
}

export function classifyResolvedTrackedChanges(
  file: File,
  operation: TextOperation
): ResolvedTrackedChange[] {
  const trackedChanges = file.getTrackedChanges().asSorted()
  if (trackedChanges.length === 0) {
    return []
  }

  const resolutions = resolutionRanges(operation)
  if (resolutions.length === 0) {
    return []
  }

  const content = file.getContent()
  if (content == null) {
    return []
  }

  const resolved: ResolvedTrackedChange[] = []
  // Preview positions leave out tracked deletions.
  let trackedDeletionOffset = 0
  let firstResolution = 0
  for (const trackedChange of trackedChanges) {
    const { range, tracking } = trackedChange
    const position = range.start - trackedDeletionOffset
    // Anonymous editors track their changes as 'anonymous'.
    const metadata = assert.MONGO_ID_REGEXP.test(tracking.userId)
      ? { user_id: tracking.userId }
      : {}
    while (
      firstResolution < resolutions.length &&
      resolutions[firstResolution].end <= range.start
    ) {
      firstResolution++
    }
    for (
      let index = firstResolution;
      index < resolutions.length && resolutions[index].start < range.end;
      index++
    ) {
      const resolution = resolutions[index]
      const start = Math.max(resolution.start, range.start)
      const end = Math.min(resolution.end, range.end)
      if (start >= end) {
        continue
      }
      const text = content.slice(start, end)
      const op =
        tracking.type === 'insert'
          ? { p: position + (start - range.start), i: text }
          : { p: position, d: text }
      resolved.push({
        action: actionFor(tracking.type, resolution.kind),
        change: { op, metadata },
      })
    }
    if (tracking.type === 'delete') {
      trackedDeletionOffset += range.length
    }
  }
  return resolved
}

export class TrackedChangeCollector {
  private readonly actions = new Map<string, WebTrackedChangeAction>()

  async collectFromChange(
    change: Change,
    snapshot: Snapshot,
    blobStore: BlobStore
  ): Promise<void> {
    // sharejs projects already report their accepts and rejects.
    if (change.getOrigin()?.getKind() !== EDITOR_ORIGIN_KIND) {
      return
    }
    const userId = change.getV2Authors()[0]
    if (!userId) {
      return
    }
    let resolvedEdits: ResolvedEdit[]
    try {
      resolvedEdits = await findResolvedEdits(change, snapshot, blobStore)
    } catch (err) {
      metrics.inc('tracked_change_events', 1, { status: 'failed' })
      logger.warn(
        { err, pathnames: change.getPathnames() },
        'failed to classify tracked changes at the flush'
      )
      return
    }
    for (const { pathname, resolved, lines } of resolvedEdits) {
      this.record(userId, pathname, resolved, lines)
    }
  }

  getActions(): WebTrackedChangeAction[] {
    return Array.from(this.actions.values())
  }

  private record(
    userId: string,
    pathname: string,
    resolved: ResolvedTrackedChange[],
    lines: string[]
  ): void {
    for (const type of ['accept', 'reject'] as const) {
      const changes = resolved
        .filter(resolution => resolution.action === type)
        .map(resolution => resolution.change)
      if (changes.length === 0) {
        continue
      }
      const previews = buildSparseChangePreviews({ changes, lines }).filter(
        preview => preview.userIds.length > 0
      )
      if (previews.length === 0) {
        continue
      }
      const key = `${type}:${userId}:${pathname}`
      const action = this.actions.get(key) ?? {
        type,
        userId,
        pathname,
        changeContributors: [],
        previews: [],
      }
      action.previews.push(...previews)
      action.changeContributors = [
        ...new Set([
          ...action.changeContributors,
          ...previews.flatMap(preview => preview.userIds),
        ]),
      ]
      this.actions.set(key, action)
    }
  }
}

type FileEdits = {
  snapshotPathname: string | null
  edits: { pathname: string; edit: TextOperation }[]
}

async function findResolvedEdits(
  change: Change,
  snapshot: Snapshot,
  blobStore: BlobStore
): Promise<ResolvedEdit[]> {
  const files: FileEdits[] = []
  const filesByPathname = new Map<string, FileEdits>()
  const fileAt = (pathname: string): FileEdits => {
    let file = filesByPathname.get(pathname)
    if (!file) {
      file = { snapshotPathname: pathname, edits: [] }
      files.push(file)
      filesByPathname.set(pathname, file)
    }
    return file
  }

  for (const operation of change.getOperations()) {
    if (operation instanceof MoveFileOperation) {
      const file = fileAt(operation.getPathname())
      filesByPathname.delete(operation.getPathname())
      if (!operation.isRemoveFile()) {
        filesByPathname.set(operation.getNewPathname(), file)
      }
      continue
    }
    if (operation instanceof AddFileOperation) {
      const file: FileEdits = { snapshotPathname: null, edits: [] }
      files.push(file)
      filesByPathname.set(operation.getPathname(), file)
      continue
    }
    if (!(operation instanceof EditFileOperation)) {
      continue
    }
    const edit = operation.getOperation()
    if (!(edit instanceof TextOperation)) {
      continue
    }
    const pathname = operation.getPathname()
    fileAt(pathname).edits.push({ pathname, edit })
  }

  const resolvedEdits: ResolvedEdit[] = []
  for (const { snapshotPathname, edits } of files) {
    if (snapshotPathname == null) {
      continue
    }
    if (!edits.some(({ edit }) => resolvesTracking(edit))) {
      continue
    }
    const snapshotFile = snapshot.getFile(snapshotPathname)
    if (!snapshotFile?.isEditable()) {
      continue
    }
    if (
      !mayHaveTrackedChanges(
        snapshotFile,
        edits.map(({ edit }) => edit)
      )
    ) {
      continue
    }
    await snapshotFile.load('eager', blobStore)
    const file = snapshotFile.clone()
    for (const { pathname, edit } of edits) {
      if (resolvesTracking(edit)) {
        const resolved = classifyResolvedTrackedChanges(file, edit)
        if (resolved.length > 0) {
          const lines = file
            .getContent({ filterTrackedDeletes: true })
            ?.split('\n')
          if (lines) {
            resolvedEdits.push({ pathname, resolved, lines })
          }
        }
      }
      file.edit(edit)
    }
  }
  return resolvedEdits
}
