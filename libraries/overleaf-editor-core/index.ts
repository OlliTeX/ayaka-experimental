export { default as AddCommentOperation } from './lib/operation/add_comment_operation.ts'
export { default as Author } from './lib/author.ts'
export * as AuthorList from './lib/author_list.ts'
export { default as Blob } from './lib/blob.ts'
export { default as BlobStoreBase } from './lib/blob_store_base.ts'
export { default as Change } from './lib/change.ts'
export { default as ChangeRequest } from './lib/change_request.ts'
export { default as ChangeNote } from './lib/change_note.ts'
export { default as Chunk } from './lib/chunk.ts'
export { default as ChunkResponse } from './lib/chunk_response.ts'
export { default as Comment } from './lib/comment.ts'
export {
  isResolved,
  isLegacyResolved,
  resolvedBy,
  resolvedAt,
  resolvedStatesEqual,
  type CommentResolution,
  type CommentResolvedState,
} from './lib/comment_resolution.ts'
export { default as DeleteCommentOperation } from './lib/operation/delete_comment_operation.ts'
export { default as File } from './lib/file.ts'
export { default as FileMap } from './lib/file_map.ts'
export { default as History } from './lib/history.ts'
export { default as Label } from './lib/label.ts'
export { default as AddFileOperation } from './lib/operation/add_file_operation.ts'
export { default as MoveFileOperation } from './lib/operation/move_file_operation.ts'
export { default as SetCommentStateOperation } from './lib/operation/set_comment_state_operation.ts'
export { default as EditFileOperation } from './lib/operation/edit_file_operation.ts'
export { default as EditNoOperation } from './lib/operation/edit_no_operation.ts'
export { default as EditOperationTransformer } from './lib/operation/edit_operation_transformer.ts'
export { default as SetFileMetadataOperation } from './lib/operation/set_file_metadata_operation.ts'
export { default as NoOperation } from './lib/operation/no_operation.ts'
export { default as Operation } from './lib/operation/index.ts'
export { default as RestoreOrigin } from './lib/origin/restore_origin.ts'
export { default as RestoreFileOrigin } from './lib/origin/restore_file_origin.ts'
export { default as RestoreProjectOrigin } from './lib/origin/restore_project_origin.ts'
export { default as Origin } from './lib/origin/index.ts'
export { EDITOR_ORIGIN_KIND } from './lib/origin/index.ts'
export { default as OtClient } from './lib/ot_client.ts'
export {
  HISTORY_FILE_TREE_STAGE,
  historyIsSourceOfTruth,
} from './lib/ot_migration_stages.ts'
export {
  chooseRootDoc,
  chooseRootDocCandidate,
  rootDocCandidate,
  setMainPathnameOperations,
  setMainBibliographyPathnameOperations,
} from './lib/root_doc.ts'
export { default as rebaseChanges } from './lib/rebase.ts'
export {
  editorChangeIdentity,
  editorChangeIdentityOf,
  isSameEditorChange,
  isChangeFrom,
} from './lib/change_identity.ts'
export { default as TextOperation } from './lib/operation/text_operation.ts'
export { default as TextOperationBuilder } from './lib/operation/text_operation_builder.ts'
export { default as EditOperation } from './lib/operation/edit_operation.ts'
export * as safePathname from './lib/safe_pathname.ts'
export {
  DOCUMENT_METADATA_KEYS,
  isDocumentMetadata,
  hasDocumentMetadataFlag,
  importedFileMetadata,
  withDocumentMetadataFlag,
} from './lib/file_metadata.ts'
export { default as Snapshot } from './lib/snapshot.ts'
export {
  DEFAULT_TEXT_EXTENSIONS,
  DEFAULT_EDITABLE_FILENAMES,
} from './lib/text_file_defaults.ts'
export * as util from './lib/util.ts'
export { default as V2DocVersions } from './lib/v2_doc_versions.ts'
export {
  InsertOp,
  RemoveOp,
  RetainOp,
  ScanOp,
} from './lib/operation/scan_op.ts'
export { default as TrackedChange } from './lib/file_data/tracked_change.ts'
export { default as TrackedChangeList } from './lib/file_data/tracked_change_list.ts'
export { default as TrackingProps } from './lib/file_data/tracking_props.ts'
export { default as Range } from './lib/range.ts'
export { default as CommentList } from './lib/file_data/comment_list.ts'
export { default as BinaryFileData } from './lib/file_data/binary_file_data.ts'
export { default as LazyStringFileData } from './lib/file_data/lazy_string_file_data.ts'
export { default as StringFileData } from './lib/file_data/string_file_data.ts'
export { default as EditOperationBuilder } from './lib/operation/edit_operation_builder.ts'
export {
  findTrackedChanges,
  createTrackedChangeIdGenerator,
  getTrackedChangeReferences,
  buildAcceptOperation,
  buildRejectOperation,
  type TrackedChangeReference,
} from './lib/operation/tracked_change_actions.ts'
export { getDocUpdaterCompatibleRanges } from './lib/doc_updater_compatible_ranges.ts'
export { namesAnotherTrackedChangeAuthor } from './lib/tracked_change_author.ts'
export {
  buildSetContentOperations,
  uploadOperations,
} from './lib/build_set_content_operations.ts'
export { detectUpload, type FileTypeConfig } from './lib/file_type.ts'
export { normaliseLineEndings } from './lib/line_endings.ts'
export { getStringLengthOfBuffer } from './lib/string_length.ts'
export {
  blobHashFromBytes,
  nextChangeLength,
  prepareUpload,
  replaceFileOperations,
  type BlobContent,
  type PreparedUpload,
} from './lib/upload.ts'
