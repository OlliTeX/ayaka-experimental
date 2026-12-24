import File from './file.ts'
import Operation from './operation/index.ts'
import TextOperation from './operation/text_operation.ts'
import TrackingProps from './file_data/tracking_props.ts'
import { buildSetContentOperations } from './build_set_content_operations.ts'
import type { BlobStore, FileMetadata } from './types.ts'

/**
 * Build the operations that append content to the end of a pathname.
 *
 * The change is a retain over the existing content followed by an insert, so
 * rebuilding it against a newer version appends after the edits made since
 * rather than reverting them. Where the pathname is free the file is created
 * holding the content, as buildSetContentOperations would.
 *
 * @throws {File.NotEditableError} if the file at the pathname is not editable
 */
async function buildAppendContentOperations({
  file,
  pathname,
  content,
  metadata = {},
  tracking,
  blobStore,
}: {
  /** existing file at the pathname */
  file: File | null | undefined
  pathname: string
  /** the content to append, separator included */
  content: string
  /** metadata for a file this creates; an existing file keeps the metadata it has */
  metadata?: FileMetadata

  /** record the insert as a tracked change */
  tracking?: { userId: string; ts: Date }
  blobStore: BlobStore
}): Promise<{ operations: Operation[]; status: 'applied' | 'noop' }> {
  if (!file) {
    return await buildSetContentOperations({
      file,
      pathname,
      content,
      metadata,
      tracking,
      blobStore,
    })
  }
  const stringLength = file.getStringLength()
  if (!file.isEditable() || stringLength == null) {
    throw new File.NotEditableError()
  }
  if (content === '') {
    return { operations: [], status: 'noop' }
  }

  const operation = new TextOperation().retain(stringLength).insert(content, {
    tracking: tracking
      ? new TrackingProps('insert', tracking.userId, tracking.ts)
      : undefined,
  })

  return {
    operations: [Operation.editFile(pathname, operation)],
    status: 'applied',
  }
}

export { buildAppendContentOperations }
