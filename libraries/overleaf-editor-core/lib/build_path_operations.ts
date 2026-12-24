import _ from 'lodash'
import File from './file.ts'
import Operation from './operation/index.ts'
import type EditOperation from './operation/edit_operation.ts'
import type StringFileData from './file_data/string_file_data.ts'
import {
  hasDocumentMetadataFlag,
  isDocumentMetadata,
  withDocumentMetadataFlag,
} from './file_metadata.ts'
import {
  buildCommentOperations,
  buildLegacyResolutionOperations,
} from './restore_edit_operations.ts'
import type { FileMetadata, ReadWriteBlobStore } from './types.ts'
import type { CommentResolution } from './comment_resolution.ts'

/**
 * `target`: write metadata as-is (project restore). `live`: keep the root doc
 * flag from the live file, and the bibliography flag only if live and target
 * agree. `liveFlagsOnly`: for an outside doc, with no metadata of its own; it
 * keeps both flags from the live file and drops all else, as ShareJS does.
 */
type DocFlagPolicy = 'target' | 'live' | 'liveFlagsOnly'

export type CommentRewrite = {
  /** new ids for target comments whose id is still in use in the project */
  commentIdMap?: Map<string, string>
  /** target comment ids to leave out */
  dropCommentIds?: Set<string>
  /**
   * written in place of the old-format `resolved: true` on restored comments,
   * which record no resolver or time
   */
  legacyResolution?: CommentResolution
  /**
   * who opened each target comment that records no creator, keyed by its id in
   * the target
   */
  creators?: Map<string, string>
}

export function withLegacyResolution(
  commentRewrite: CommentRewrite | undefined,
  legacyResolution: CommentResolution | undefined
): CommentRewrite | undefined {
  if (legacyResolution == null) return commentRewrite
  return { ...commentRewrite, legacyResolution }
}

/** `before` holds removals, ordered ahead of every add and edit */
export type PathOperations = {
  pathname: string
  before: Operation[]
  after: Operation[]
}

/**
 * Turn the file at `pathname` into `targetFile`. A doc is edited in place, so
 * an open client follows and its comments survive; anything else is replaced
 * by hash.
 *
 * @param opts.edit turns the live doc into the wanted one, both loaded
 */
async function buildPathOperations(
  pathname: string,
  {
    liveFile,
    targetFile,
    metadata,
    edit,
    commentRewrite,
    blobStore,
  }: {
    /** the file as history holds it now */
    liveFile: File | null | undefined
    /** the file wanted at the pathname */
    targetFile: File
    metadata: FileMetadata
    edit: (
      live: StringFileData,
      wanted: StringFileData
    ) => EditOperation[] | Promise<EditOperation[]>
    commentRewrite?: CommentRewrite
    blobStore: ReadWriteBlobStore
  }
): Promise<{ before: Operation[]; after: Operation[] }> {
  if (liveFile == null) {
    return {
      before: [],
      after: [
        await addOperation(
          pathname,
          targetFile,
          metadata,
          blobStore,
          commentRewrite
        ),
      ],
    }
  }

  if (cheapContentCheckMatches(liveFile, targetFile, commentRewrite)) {
    // Content and ranges already match; only the metadata can differ here.
    return {
      before: [],
      after: _.isEqual(liveFile.getMetadata(), metadata)
        ? []
        : [Operation.setFileMetadata(pathname, metadata)],
    }
  }

  if (!liveFile.isEditable() || !targetFile.isEditable()) {
    return {
      before: [Operation.removeFile(pathname)],
      after: [
        await addOperation(
          pathname,
          targetFile,
          metadata,
          blobStore,
          commentRewrite
        ),
      ],
    }
  }

  // A copy, so the snapshot doesn't keep each doc's text after its edit.
  const live = await liveFile.clone().loadEager(blobStore)
  const wanted = await targetFile.loadEager(blobStore)
  const after: Operation[] = (await edit(live, wanted)).map(operation =>
    Operation.editFile(pathname, operation)
  )
  if (!_.isEqual(liveFile.getMetadata(), metadata)) {
    after.push(Operation.setFileMetadata(pathname, metadata))
  }
  return { before: [], after }
}

async function addOperation(
  pathname: string,
  targetFile: File,
  metadata: FileMetadata,
  blobStore: ReadWriteBlobStore,
  commentRewrite?: CommentRewrite
): Promise<Operation> {
  if (
    !needsCommentRewrite(targetFile, commentRewrite) &&
    !mayHoldLegacyResolution(targetFile, commentRewrite) &&
    targetFile.getHash() != null
  ) {
    // Reusing the file keeps its known lengths, saving history a blob lookup.
    const file = targetFile.clone()
    file.setMetadata(metadata)
    return Operation.addFile(pathname, file)
  }

  // A comment rewrite changes the ranges blob, and a file with no hash has
  // nothing to reuse, so both are stored fresh. Loaded on a clone: a retry
  // builds from the same target file.
  const data = await targetFile.clone().loadEager(blobStore)
  for (const operation of buildCommentOperations(data, data, commentRewrite)) {
    data.edit(operation)
  }
  for (const operation of buildLegacyResolutionOperations(
    data,
    commentRewrite?.legacyResolution
  )) {
    data.edit(operation)
  }
  const raw = await data.store(blobStore)
  return Operation.addFile(
    pathname,
    File.fromHash(raw.hash, raw.rangesHash, metadata)
  )
}

function needsCommentRewrite(
  targetFile: File,
  commentRewrite?: CommentRewrite
): boolean {
  return Boolean(
    targetFile.isEditable() &&
    (commentRewrite?.commentIdMap?.size ||
      commentRewrite?.dropCommentIds?.size ||
      commentRewrite?.creators?.size)
  )
}

/**
 * Whether a copy of the file might hold old-format resolved comments that
 * `legacyResolution` should replace. A file stored by hash with no ranges has
 * no comments, so it can be reused without loading.
 */
function mayHoldLegacyResolution(
  targetFile: File,
  commentRewrite?: CommentRewrite
): boolean {
  return Boolean(
    commentRewrite?.legacyResolution != null &&
    targetFile.isEditable() &&
    (targetFile.getHash() == null || targetFile.getRangesHash() != null)
  )
}

/**
 * The metadata a file is written with, per {@link DocFlagPolicy}.
 */
function restoredMetadata(
  targetFile: File,
  liveFile: File | null | undefined,
  docFlags: DocFlagPolicy
): FileMetadata {
  if (docFlags === 'liveFlagsOnly') {
    const liveMetadata = liveFile?.getMetadata()
    return withDocumentMetadataFlag(
      withDocumentMetadataFlag(
        {},
        'main',
        hasDocumentMetadataFlag(liveMetadata, 'main')
      ),
      'mainBibliography',
      hasDocumentMetadataFlag(liveMetadata, 'mainBibliography')
    )
  }

  const metadata = _.cloneDeep(targetFile.getMetadata())
  if (docFlags === 'target') return metadata

  // A file recording where it was imported from cannot also be the root doc.
  if (!isDocumentMetadata(metadata)) {
    return metadata
  }

  const liveMetadata = liveFile?.getMetadata()
  const main = hasDocumentMetadataFlag(liveMetadata, 'main')
  const mainBibliography =
    hasDocumentMetadataFlag(liveMetadata, 'mainBibliography') &&
    hasDocumentMetadataFlag(metadata, 'mainBibliography')

  return withDocumentMetadataFlag(
    withDocumentMetadataFlag(metadata, 'main', main),
    'mainBibliography',
    mainBibliography
  )
}

function cheapContentCheckMatches(
  liveFile: File,
  targetFile: File,
  commentRewrite: CommentRewrite | undefined
): boolean {
  const liveHash = liveFile.getHash()
  const targetHash = targetFile.getHash()
  return (
    liveHash != null &&
    targetHash != null &&
    liveHash === targetHash &&
    liveFile.getRangesHash() === targetFile.getRangesHash() &&
    liveFile.isEditable() === targetFile.isEditable() &&
    !needsCommentRewrite(targetFile, commentRewrite)
  )
}

function assemble(
  removals: Operation[],
  built: ReadonlyArray<PathOperations>
): Operation[] {
  return [
    ...removals,
    ...built.flatMap(({ before }) => before),
    ...built.flatMap(({ after }) => after),
  ]
}

export { addOperation, assemble, buildPathOperations, restoredMetadata }
