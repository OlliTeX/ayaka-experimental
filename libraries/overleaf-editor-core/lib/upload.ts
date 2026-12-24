import _ from 'lodash'
import Blob from './blob.ts'
import File from './file.ts'
import Operation from './operation/index.ts'
import AddFileOperation from './operation/add_file_operation.ts'
import MoveFileOperation from './operation/move_file_operation.ts'
import TrackingProps from './file_data/tracking_props.ts'
import { detectUpload, type FileTypeConfig } from './file_type.ts'
import { normaliseLineEndings } from './line_endings.ts'
import { getStringLengthOfBuffer } from './string_length.ts'
import type { FileMetadata, RangesBlob } from './types.ts'

export type BlobContent = { blob: Blob; bytes: Uint8Array }

export type PreparedUpload = {
  blob: Blob
  rangesBlob?: Blob
  contents: BlobContent[]
  text?: string
}

export async function blobHashFromBytes(bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\x00`)
  const object = new Uint8Array(header.byteLength + bytes.byteLength)
  object.set(header)
  object.set(bytes, header.byteLength)
  const digest = await globalThis.crypto.subtle.digest('SHA-1', object)
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

async function blobContent(
  bytes: Uint8Array,
  stringLength?: number
): Promise<BlobContent> {
  const hash = await blobHashFromBytes(bytes)
  return { blob: new Blob(hash, bytes.byteLength, stringLength), bytes }
}

export async function prepareUpload(
  bytes: Uint8Array,
  {
    pathname,
    tracking,
  }: { pathname: string; tracking?: { userId: string; ts: Date } },
  config: FileTypeConfig
): Promise<PreparedUpload> {
  const detected = detectUpload(bytes, { pathname }, config)
  if (detected.kind === 'binary') {
    const stringLength =
      bytes.byteLength > Blob.MAX_EDITABLE_BYTE_LENGTH_BOUND
        ? null
        : getStringLengthOfBuffer(bytes)
    const content = await blobContent(bytes, stringLength ?? undefined)
    return { blob: content.blob, contents: [content] }
  }

  const text = normaliseLineEndings(detected.content)
  const content = await blobContent(new TextEncoder().encode(text), text.length)
  if (!tracking || text.length === 0) {
    return { blob: content.blob, contents: [content], text }
  }

  const ranges: RangesBlob = {
    comments: [],
    trackedChanges: [
      {
        range: { pos: 0, length: text.length },
        tracking: new TrackingProps(
          'insert',
          tracking.userId,
          tracking.ts
        ).toRaw(),
      },
    ],
  }
  const rangesContent = await blobContent(
    new TextEncoder().encode(JSON.stringify(ranges))
  )
  return {
    blob: content.blob,
    rangesBlob: rangesContent.blob,
    contents: [content, rangesContent],
    text,
  }
}

export function replaceFileOperations(
  file: File | null | undefined,
  pathname: string,
  blob: Blob,
  rangesBlob?: Blob,
  metadata: FileMetadata = {}
): Operation[] {
  if (file && file.getHash() === blob.getHash()) {
    // LazyStringFileData yields no hash with buffered changes, no false-positive hash matches possible.
    return _.isEqual(file.getMetadata(), metadata)
      ? []
      : [Operation.setFileMetadata(pathname, metadata)]
  }
  const operations: Operation[] = []
  if (file) {
    operations.push(Operation.removeFile(pathname))
  }
  operations.push(
    Operation.addFile(
      pathname,
      File.createLazyFromBlobs(blob, rangesBlob, metadata)
    )
  )
  return operations
}

// Under real-time's maxUpdateSize (7 MiB + 64 KiB), whose refusal is final, and
// the 12 MB request bodies history-v1 and web take.
export const MAX_CHANGE_JSON_BYTES = 6 * 1024 * 1024

export function jsonByteLength(operations: Operation[]): number {
  const encoder = new TextEncoder()
  let bytes = 0
  for (const operation of operations) {
    bytes += encoder.encode(JSON.stringify(operation.toRaw())).byteLength
  }
  return bytes
}

// An added file goes alone, with the removal it replaces: a request carries one file's content.
export function nextChangeLength(
  operations: Operation[],
  maxBytes: number = MAX_CHANGE_JSON_BYTES
): number {
  const added = operations.findIndex(
    operation => operation instanceof AddFileOperation
  )
  if (added === -1) return lengthWithin(operations, maxBytes)
  const previous = operations[added - 1]
  const replaced =
    previous instanceof MoveFileOperation &&
    previous.isRemoveFile() &&
    previous.getPathname() ===
      (operations[added] as AddFileOperation).getPathname()
  const start = replaced ? added - 1 : added
  return start > 0
    ? lengthWithin(operations.slice(0, start), maxBytes)
    : added + 1
}

function lengthWithin(operations: Operation[], maxBytes: number): number {
  let bytes = 0
  for (const [index, operation] of operations.entries()) {
    bytes += jsonByteLength([operation])
    if (index > 0 && bytes > maxBytes) return index
  }
  return operations.length
}
