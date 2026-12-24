import OError from '@overleaf/o-error'
import * as core from '@overleaf/editor-core'
import { buildSetContentOperations } from '@overleaf/editor-core/lib/build_set_content_operations.js'
import assert from './assert.ts'
import * as chunkStore from './chunk_store/index.ts'
import { BlobStore } from './blob_store/index.ts'
import type { Origin } from '@overleaf/editor-core'
import type { FileMetadata } from '@overleaf/editor-core/lib/types.ts'

const { Change, TextOperation } = core

export class ContentTooLargeError extends OError {}
export class BlobNotFoundError extends OError {}

/**
 * Build a change that sets the content of a pathname (a setDoc-like upsert).
 *
 * Computes the change against the current head (persisted chunk plus buffered
 * changes) without committing it. The caller is responsible for committing
 * the change with `baseVersion` as the expected end version, rebasing or
 * transforming it first if the head has moved on in the meantime.
 *
 * New content is stored in the blob store as a side effect, so the returned
 * change is cheap to serialize and can be committed as-is later.
 *
 * @return the change to commit (null when the content and metadata already
 *         match) and the version of the head it was built against
 */
export async function buildSetContentChange(
  projectId: string,
  pathname: string,
  opts: {
    /** new doc content (exactly one of content and blobHash must be given) */
    content?: string
    /** hash of an already created blob with the new binary file content */
    blobHash?: string
    /** metadata for the file; the file's metadata is always replaced with this value (defaults to empty metadata) */
    metadata?: FileMetadata
    userId?: string
    timestamp: Date
    origin: Origin
    /** record the change as tracked changes (ignored when blobHash is given) */
    trackChanges?: boolean
  }
): Promise<{ change: core.Change | null; baseVersion: number }> {
  const {
    content,
    blobHash,
    metadata,
    userId,
    timestamp,
    origin,
    trackChanges = false,
  } = opts

  assert.projectId(projectId, 'bad projectId')
  if (content != null && content.length > TextOperation.MAX_STRING_LENGTH) {
    throw new ContentTooLargeError('content is too large', {
      projectId,
      pathname,
      contentLength: content.length,
    })
  }
  if ((content == null) === (blobHash == null)) {
    throw new OError(
      'buildSetContentChange: exactly one of content and blobHash must be given',
      { projectId, pathname }
    )
  }
  if (trackChanges && !userId) {
    throw new OError('buildSetContentChange: trackChanges requires a userId', {
      projectId,
      pathname,
    })
  }

  const blobStore = new BlobStore(projectId)
  let blob: core.Blob | undefined
  if (blobHash != null) {
    const found = await blobStore.getBlob(blobHash)
    if (found == null) {
      throw new BlobNotFoundError('blob not found', { projectId, blobHash })
    }
    blob = found
  }

  const tracking =
    trackChanges && userId ? { userId, ts: timestamp } : undefined

  const chunk = await chunkStore.loadLatest(projectId)
  const snapshot = chunk.getSnapshot()
  snapshot.applyAll(chunk.getChanges())
  const baseVersion = chunk.getEndVersion()

  const { operations, status } = await buildSetContentOperations({
    file: snapshot.getFile(pathname),
    pathname,
    content,
    blob,
    metadata,
    tracking,
    blobStore,
  })
  if (status === 'noop') {
    return { change: null, baseVersion }
  }

  const change = new Change(
    operations,
    timestamp,
    [],
    origin,
    userId ? [userId] : []
  )
  return { change, baseVersion }
}
