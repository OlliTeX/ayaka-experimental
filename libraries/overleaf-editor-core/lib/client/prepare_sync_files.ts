import type { Readable } from 'node:stream'
import { buffer } from 'node:stream/consumers'
import OError from '@overleaf/o-error'
import pMap from 'p-map'
import Blob from '../blob.ts'
import { blobHashFromBuffer } from '../blob_utils.ts'
import { detectBuffer, needsContent } from '../file_type_detector.ts'
import type { ExistingType, FileTypeConfig } from '../file_type_detector.ts'
import { isDocumentMetadata } from '../file_metadata.ts'
import { rootDocCandidate } from '../root_doc.ts'
import type File from '../file.ts'
import type Snapshot from '../snapshot.ts'
import type { SyncMove, SyncUpsert } from '../build_sync_operations.ts'
import type { SyncDelta } from '../sync_delta.ts'
import type {
  ReadWriteBlobStore,
  RootDocCandidate,
  SourceHash,
} from '../types.ts'
import type { HistoryV1Client } from './client.ts'
import { FILE_PIPELINE_CONCURRENCY } from './limits.ts'

/** The bytes of the file the outside source has at a pathname, as a stream. */
export type OpenFile = (pathname: string) => Promise<Readable>

const byPathname = <T extends RootDocCandidate | SourceHash>(a: T, b: T) =>
  a.pathname < b.pathname ? -1 : a.pathname > b.pathname ? 1 : 0

/**
 * Classify and store each file the delta writes as web would at that pathname,
 * with a doc's line endings made `\n`. A file binary by name and size is
 * streamed under the source's hash, which history gives the same bytes, or not
 * read at all where history has it.
 *
 * @param opts.blobStore stores docs, so a caching store has them for the build
 * @param opts.collectRootDocCandidates for a new project, which needs a root doc
 * @param opts.uploadTimeoutMs how long a streamed file may take to reach
 *   history, as long as the source may take to send it
 */
async function prepareSyncFiles({
  client,
  historyId,
  head,
  upserts,
  moves,
  openFile,
  fileTypeConfig,
  blobStore,
  collectRootDocCandidates = false,
  uploadTimeoutMs,
}: {
  client: HistoryV1Client
  historyId: string
  /** the project as history holds it, for the type of what is there now */
  head: Snapshot
  upserts: SyncDelta['upserts']
  moves: SyncDelta['moves']
  openFile: OpenFile
  fileTypeConfig: FileTypeConfig
  blobStore: ReadWriteBlobStore
  collectRootDocCandidates?: boolean
  uploadTimeoutMs?: number
}): Promise<{
  upserts: SyncUpsert[]
  moves: SyncMove[]
  rootDocCandidates: RootDocCandidate[]
  sourceHashes: SourceHash[]
}> {
  const rootDocCandidates: RootDocCandidate[] = []

  const sourceHashes: SourceHash[] = []

  const prepare = async (
    pathname: string,
    existing: File | null | undefined,
    hash?: string,
    byteLength?: number
  ): Promise<Blob> => {
    const existingType: ExistingType =
      existing == null
        ? null
        : existing.isEditable() && isDocumentMetadata(existing.getMetadata())
          ? 'doc'
          : 'file'

    if (
      hash != null &&
      byteLength != null &&
      !needsContent(pathname, byteLength, existingType, fileTypeConfig)
    ) {
      let blob: Blob
      try {
        blob = new Blob(hash, byteLength)
      } catch (err) {
        throw OError.tag(err, 'source gave a bad hash or size', { pathname })
      }
      if (!(await client.headBlob(historyId, blob.getHash()))) {
        await client.putBlobFromStream(
          historyId,
          blob.getHash(),
          await openFile(pathname),
          byteLength,
          { timeoutMs: uploadTimeoutMs }
        )
      }
      return blob
    }

    const bytes = await buffer(await openFile(pathname))
    const detected = detectBuffer(
      bytes,
      { pathname, existingType },
      fileTypeConfig
    )
    if (detected.kind === 'text') {
      const content = detected.content.replace(/\r\n|\r/g, '\n')
      if (collectRootDocCandidates) {
        const candidate = rootDocCandidate(pathname, content)
        if (candidate) rootDocCandidates.push(candidate)
      }
      const blob = await blobStore.putString(content)
      const sourceHash = blobHashFromBuffer(bytes)
      if (sourceHash !== blob.getHash()) {
        sourceHashes.push({ pathname, sourceHash, hash: blob.getHash() })
      }

      return blob
    }

    const binaryHash = blobHashFromBuffer(bytes)
    await client.putBlobFromBuffer(historyId, binaryHash, bytes)
    return new Blob(binaryHash, bytes.byteLength)
  }

  const preparedUpserts = await pMap(
    upserts,
    async ({ pathname, hash, byteLength }) => ({
      pathname,
      blob: await prepare(pathname, head.getFile(pathname), hash, byteLength),
    }),
    { concurrency: FILE_PIPELINE_CONCURRENCY }
  )
  const preparedMoves = await pMap(
    moves,
    async ({ from, to, hash, byteLength }) => ({
      from,
      to,
      // Classified as a file arriving at its target, so a move whose type
      // changes becomes a replacement.
      blob: await prepare(to, head.getFile(to), hash, byteLength),
    }),
    { concurrency: FILE_PIPELINE_CONCURRENCY }
  )

  return {
    upserts: preparedUpserts,
    moves: preparedMoves,
    rootDocCandidates: rootDocCandidates.sort(byPathname),
    sourceHashes: sourceHashes.sort(byPathname),
  }
}

export { prepareSyncFiles }
