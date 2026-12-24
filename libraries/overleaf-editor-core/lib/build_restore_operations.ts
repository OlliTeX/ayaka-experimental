import _ from 'lodash'
import pMap from 'p-map'
import Comment from './comment.ts'
import File from './file.ts'
import Operation from './operation/index.ts'
import StringFileData from './file_data/string_file_data.ts'
import { RestoreTooLargeError } from './errors.ts'
import {
  hasDocumentMetadataFlag,
  isDocumentMetadata,
  withDocumentMetadataFlag,
} from './file_metadata.ts'
import { buildRestoreEditOperations } from './restore_edit_operations.ts'
import {
  addOperation,
  assemble,
  buildPathOperations,
  restoredMetadata,
  withLegacyResolution,
} from './build_path_operations.ts'
import {
  type CommentResolution,
  isLegacyResolved,
} from './comment_resolution.ts'
import type { CommentRewrite, PathOperations } from './build_path_operations.ts'
import { ChangeBodyBudget } from './fit_change_body.ts'
import type Snapshot from './snapshot.ts'
import type { ReadWriteBlobStore } from './types.ts'

const RESTORE_CONCURRENCY = 5

/**
 * A doc is edited in place so a client with it open follows the restore;
 * anything else is replaced by hash so this stays cheap regardless of size.
 */
async function buildRestoreFileOperations({
  liveFile,
  targetFile,
  pathname,
  commentRewrite: givenCommentRewrite,
  legacyResolution,
  blobStore,
}: {
  /** the file as history holds it now */
  liveFile: File | null | undefined
  /** the file as it stood at the restored version */
  targetFile: File
  pathname: string
  commentRewrite?: CommentRewrite
  /**
   * written in place of the old-format `resolved: true` on restored comments,
   * typically the restoring user and the current time
   */
  legacyResolution?: CommentResolution
  blobStore: ReadWriteBlobStore
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  const commentRewrite = withLegacyResolution(
    givenCommentRewrite,
    legacyResolution
  )
  const { before, after } = await buildPathOperations(pathname, {
    liveFile,
    targetFile,
    metadata: restoredMetadata(targetFile, liveFile, 'live'),
    edit: (live, wanted) =>
      buildRestoreEditOperations(live, wanted, commentRewrite),
    commentRewrite,
    blobStore,
  })
  const operations = [...before, ...after]
  return { operations, status: operations.length > 0 ? 'applied' : 'noop' }
}

/**
 * @return `before` holds removals, ordered ahead of every add and edit
 */
async function buildForPathname(
  pathname: string,
  {
    head,
    target,
    commentRewrite,
    blobStore,
  }: {
    head: Snapshot
    target: Snapshot
    commentRewrite?: CommentRewrite
    blobStore: ReadWriteBlobStore
  }
): Promise<{ before: Operation[]; after: Operation[] }> {
  const liveFile = head.getFile(pathname)
  const targetFile = target.getFile(pathname)
  if (targetFile == null) {
    throw new Error('Unexpected missing target file')
  }

  return await buildPathOperations(pathname, {
    liveFile,
    targetFile,
    metadata: restoredMetadata(targetFile, liveFile, 'target'),
    edit: (live, wanted) =>
      buildRestoreEditOperations(live, wanted, commentRewrite),
    commentRewrite,
    blobStore,
  })
}

/**
 * Removals are ordered first, so a pathname turning from a file into a folder
 * is free before the file below it is added.
 *
 * @throws {RestoreTooLargeError} where `maxBytes` cannot be met
 */
async function buildRestoreProjectOperations({
  head,
  target,
  commentRewrites,
  legacyResolution,
  maxBytes,
  blobStore,
}: {
  /** the project as history holds it now */
  head: Snapshot
  /** the project as it stood at the restored version */
  target: Snapshot
  /** keyed by pathname */
  commentRewrites?: Map<string, CommentRewrite>
  /** see {@link buildRestoreFileOperations} */
  legacyResolution?: CommentResolution
  /**
   * the most the serialized operations may weigh; beyond it the heaviest edits
   * become replacements by hash, see {@link ChangeBodyBudget}
   */
  maxBytes?: number
  blobStore: ReadWriteBlobStore
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  const restored = [...target.getFilePathnames()].sort()

  const removals: Operation[] = []
  for (const pathname of head.getFilePathnames().sort()) {
    if (target.getFile(pathname) == null) {
      removals.push(Operation.removeFile(pathname))
    }
  }

  const built: PathOperations[] = await pMap(
    restored,
    async pathname => ({
      pathname,
      ...(await buildForPathname(pathname, {
        head,
        target,
        commentRewrite: withLegacyResolution(
          commentRewrites?.get(pathname),
          legacyResolution
        ),
        blobStore,
      })),
    }),
    { concurrency: RESTORE_CONCURRENCY }
  )

  if (maxBytes != null) {
    const budget = new ChangeBodyBudget(removals, {
      maxBytes,
      downgrade: async ({ pathname }) => {
        const targetFile = target.getFile(pathname) as File
        return {
          before:
            head.getFile(pathname) == null
              ? []
              : [Operation.removeFile(pathname)],
          after: [
            await addOperation(
              pathname,
              targetFile,
              targetFile.getMetadata(),
              blobStore,
              withLegacyResolution(
                commentRewrites?.get(pathname),
                legacyResolution
              )
            ),
          ],
        }
      },
    })
    for (const entry of built) {
      await budget.take(entry)
    }
    if (!budget.fits()) {
      throw new RestoreTooLargeError('restore does not fit in one change', {
        maxBytes,
        files: built.length,
      })
    }
  }

  const operations = assemble(removals, built)
  return {
    operations,
    status: operations.length > 0 ? 'applied' : 'noop',
  }
}

/**
 * Add the file as a copy referenced by hash. Its root doc and bibliography
 * flags are kept only if no other file in the project holds them.
 */
async function buildAddRestoredFileOperations({
  file,
  pathname,
  head,
  commentRewrite: givenCommentRewrite,
  legacyResolution,
  blobStore,
}: {
  /** the file that version held */
  file: File | null | undefined
  /** a pathname nothing is at */
  pathname: string
  /** the project as history holds it now */
  head: Snapshot
  commentRewrite?: CommentRewrite
  /** see {@link buildRestoreFileOperations} */
  legacyResolution?: CommentResolution
  blobStore: ReadWriteBlobStore
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  if (file == null) return { operations: [], status: 'noop' }
  const commentRewrite = withLegacyResolution(
    givenCommentRewrite,
    legacyResolution
  )

  const fileMetadata = _.cloneDeep(file.getMetadata())
  let metadata = fileMetadata
  if (isDocumentMetadata(fileMetadata)) {
    const main =
      head.getPathnameWithDocFlag('main') == null &&
      hasDocumentMetadataFlag(fileMetadata, 'main')
    const mainBibliography =
      head.getPathnameWithDocFlag('mainBibliography') == null &&
      hasDocumentMetadataFlag(fileMetadata, 'mainBibliography')
    metadata = withDocumentMetadataFlag(
      withDocumentMetadataFlag(fileMetadata, 'main', main),
      'mainBibliography',
      mainBibliography
    )
  }

  const rekeyed = await rekeyComments(file, commentRewrite, blobStore)
  return {
    operations: [await addOperation(pathname, rekeyed, metadata, blobStore)],
    status: 'applied',
  }
}

/**
 * Returns the file itself when there's nothing to re-key; otherwise rewrites
 * comments on a copy referenced by a fresh hash.
 */
async function rekeyComments(
  file: File,
  commentRewrite: CommentRewrite | undefined,
  blobStore: ReadWriteBlobStore
): Promise<File> {
  const { commentIdMap, dropCommentIds, legacyResolution, creators } =
    commentRewrite ?? {}
  if (
    !commentIdMap?.size &&
    !dropCommentIds?.size &&
    !legacyResolution &&
    !creators?.size
  ) {
    return file
  }
  if (!file.isEditable()) return file
  // Stored by hash with no ranges: no comments to rewrite.
  if (file.getHash() != null && file.getRangesHash() == null) return file

  // Loaded on a clone: the file keeps its hashes, so where nothing needs
  // rewriting it is reused as it is, and later attempts decide from the same
  // state.
  const data = await file.clone().loadEager(blobStore)
  if (data.getComments().length === 0) return file

  // Rewritten on a copy: the source snapshot is read again by later attempts
  // and must keep the ids it actually held.
  const copy = StringFileData.fromRaw(data.toRaw())
  const comments = copy.getComments()
  let changed = false
  for (const comment of comments.toArray()) {
    if (dropCommentIds?.has(comment.id)) {
      comments.delete(comment.id)
      changed = true
      continue
    }
    const newId = commentIdMap?.get(comment.id) ?? comment.id
    const restamp =
      legacyResolution != null && isLegacyResolved(comment.resolved)
    const createdBy = comment.createdBy ?? creators?.get(comment.id)
    if (newId === comment.id && !restamp && createdBy === comment.createdBy) {
      continue
    }
    comments.delete(comment.id)
    comments.add(
      new Comment(
        newId,
        comment.ranges.slice(),
        restamp ? legacyResolution : comment.resolved,
        createdBy
      )
    )
    changed = true
  }
  if (!changed) return file

  const raw = await copy.store(blobStore)
  return File.fromHash(raw.hash, raw.rangesHash, file.getMetadata())
}

export {
  buildRestoreFileOperations,
  buildRestoreProjectOperations,
  buildAddRestoredFileOperations,
}
