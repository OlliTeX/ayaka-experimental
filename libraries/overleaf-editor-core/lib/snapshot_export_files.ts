import pMap from 'p-map'
import type Snapshot from './snapshot.ts'
import type { ReadonlyBlobStore } from './types.ts'
import { FILE_PIPELINE_CONCURRENCY } from './client/limits.ts'

/**
 * A file as an outside copy of the project should hold it: by the hash of its
 * blob where the blob holds exactly that, and as content otherwise.
 */
export type ExportFile =
  | { pathname: string; hash: string }
  | { pathname: string; content: string }

/**
 * Every file of a project, ready to write elsewhere, sorted by pathname. A doc
 * with ranges or unstored edits goes as content, without its tracked deletes;
 * the rest go by hash, which is git's blob sha for the same bytes.
 */
async function listExportFiles(
  snapshot: Snapshot,
  blobStore: ReadonlyBlobStore
): Promise<ExportFile[]> {
  return await pMap(
    snapshot.getFilePathnames().sort(),
    async pathname => {
      const file = snapshot.getFile(pathname)!
      const hash = file.getHash()
      if (
        hash != null &&
        (file.isEditable() === false || file.getRangesHash() == null)
      ) {
        return { pathname, hash }
      }
      const data = await file.loadEager(blobStore)
      return {
        pathname,
        content: data.getContent({ filterTrackedDeletes: true }),
      }
    },
    { concurrency: FILE_PIPELINE_CONCURRENCY }
  )
}

export { listExportFiles }
