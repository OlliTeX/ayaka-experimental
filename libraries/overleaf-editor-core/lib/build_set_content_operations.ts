import _ from 'lodash'
import OError from '@overleaf/o-error'
import File from './file.ts'
import Operation from './operation/index.ts'
import TrackingProps from './file_data/tracking_props.ts'
import { diffAsTextOperation } from './diff_as_text_operation.ts'
import {
  MAX_CHANGE_JSON_BYTES,
  jsonByteLength,
  replaceFileOperations,
  type PreparedUpload,
} from './upload.ts'
import { importedFileMetadata } from './file_metadata.ts'
import type Blob from './blob.ts'
import type StringFileData from './file_data/string_file_data.ts'
import type { FileMetadata, ReadWriteBlobStore, RangesBlob } from './types.ts'

/**
 * Build the operations that set the content of a pathname (a setDoc-like
 * upsert).
 *
 * Exactly one of `content` (editable doc) and `blob` (binary file) must be
 * provided. An existing editable doc is edited in place with a minimal diff
 * (see diffAsTextOperation); any other case replaces or creates the file at
 * the pathname. New content is stored in the blob store and referenced by
 * hash, so the returned operations are cheap to serialize.
 */
async function buildSetContentOperations({
  file,
  pathname,
  content,
  blob,
  metadata = {},
  tracking,
  blobStore,
}: {
  /** existing file at the pathname */
  file: File | null | undefined
  pathname: string
  /** new doc content */
  content?: string
  /** blob with the new file content */
  blob?: Blob
  /** metadata for the file; the file's metadata is always replaced with this value (defaults to empty metadata) */
  metadata?: FileMetadata
  /** record the change as tracked changes (ignored when replacing with a blob) */
  tracking?: { userId: string; ts: Date }
  blobStore: ReadWriteBlobStore
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  if ((content == null) === (blob == null)) {
    throw new OError(
      'buildSetContentOperations: exactly one of content and blob must be given',
      { pathname }
    )
  }

  if (content != null) {
    if (file) {
      // Eager loading resolves both the editability of files whose data is a
      // bare hash and the content to diff against.
      await file.load('eager', blobStore)
      if (file.isEditable()) {
        return buildEditOperations(file, pathname, content, metadata, tracking)
      }
    }
    blob = await blobStore.putString(content)
  }
  if (blob == null) {
    throw new OError('buildSetContentOperations: no blob', { pathname })
  }

  if (file && file.getHash() === blob.getHash()) {
    // LazyStringFileData yields no hash with buffered changes, no false-positive hash matches possible.
    if (_.isEqual(file.getMetadata(), metadata)) {
      return { operations: [], status: 'noop' }
    }
    return {
      operations: [Operation.setFileMetadata(pathname, metadata)],
      status: 'applied',
    }
  }

  let rangesBlob
  if (content != null && content.length > 0 && tracking) {
    // Record the whole new doc as a tracked insert.
    const ranges: RangesBlob = {
      comments: [],
      trackedChanges: [
        {
          range: { pos: 0, length: content.length },
          tracking: new TrackingProps(
            'insert',
            tracking.userId,
            tracking.ts
          ).toRaw(),
        },
      ],
    }
    rangesBlob = await blobStore.putObject(ranges)
  }

  return {
    operations: replaceFileOperations(
      file,
      pathname,
      blob,
      rangesBlob,
      metadata
    ),
    status: 'applied',
  }
}

/**
 * @param file eagerly loaded editable file
 * @param metadata metadata to set on the doc
 */
function buildEditOperations(
  file: File,
  pathname: string,
  content: string,
  metadata: FileMetadata,

  tracking?: { userId: string; ts: Date }
): { operations: Operation[]; status: 'applied' | 'noop' } {
  const fileData = file.data as StringFileData
  const textOperation = diffAsTextOperation(
    fileData,
    content,
    tracking ? { tracking } : {}
  )
  const operations: Operation[] = []
  if (!textOperation.isNoop()) {
    operations.push(Operation.editFile(pathname, textOperation))
  }
  if (!_.isEqual(file.getMetadata(), metadata)) {
    operations.push(Operation.setFileMetadata(pathname, metadata))
  }
  if (operations.length === 0) {
    return { operations, status: 'noop' }
  }
  return { operations, status: 'applied' }
}

function uploadOperations(
  file: File | null | undefined,
  pathname: string,
  upload: PreparedUpload,
  {
    importedAt,
    tracking,
  }: { importedAt: Date; tracking?: { userId: string; ts: Date } }
): Operation[] {
  if (upload.text == null) {
    return replaceFileOperations(
      file,
      pathname,
      upload.blob,
      undefined,
      importedFileMetadata(importedAt)
    )
  }
  if (file && file.getContent() != null) {
    const { operations } = buildEditOperations(
      file,
      pathname,
      upload.text,
      {},
      tracking
    )
    // JSON can make text up to six times longer (`\u0001`).
    if (jsonByteLength(operations) <= MAX_CHANGE_JSON_BYTES) return operations
  }
  return replaceFileOperations(file, pathname, upload.blob, upload.rangesBlob)
}

export { buildSetContentOperations, uploadOperations }
