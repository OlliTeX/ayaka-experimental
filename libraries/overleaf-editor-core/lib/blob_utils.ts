/**
 * What history needs to know about a piece of content before it can store it:
 * the hash it is addressed by, whether its bytes count as editable text, and,
 * for content already written to disk, both at once as a {@link Blob}.
 *
 * This module is Node-only: it hashes with node:crypto and reads files. It
 * must never be reachable from index.js, because editor-core is bundled for
 * the browser. Consumers deep import it, which the package exports allow:
 *
 *     import { blobHashFromFile } from '@overleaf/editor-core/lib/blob_utils.js'
 */

import crypto from 'node:crypto'

import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import Blob from './blob.ts'
import { getStringLengthOfBuffer } from './string_length.ts'

function createBlobHash(byteLength: number): crypto.Hash {
  if (!Number.isInteger(byteLength) || byteLength < 0) {
    // Without this the header carries "blob NaN\0" and the digest is a
    // plausible-looking hash of nothing in particular.
    throw new TypeError(`blobHash: bad byteLength: ${byteLength}`)
  }
  const hash = crypto.createHash('sha1')
  hash.setEncoding('hex')
  hash.update('blob ' + byteLength + '\x00')
  return hash
}

/**
 * The git blob hash: sha1("blob " + byteLength + "\0" + content).
 *
 * This is how history-v1 addresses blobs, and it is byte-for-byte git's own
 * blob object hash, so the hash history stores for a file is also the sha that
 * file has in a git repository. {@link File.EMPTY_FILE_HASH} is git's empty-blob
 * hash for the same reason.
 *
 * @return hexadecimal SHA-1 hash
 */
function blobHashFromString(string: string): string {
  // The header counts bytes, not characters. Hashing the string length instead
  // makes every non-ASCII file disagree with git and with history.
  const hash = createBlobHash(Buffer.byteLength(string))
  hash.update(string, 'utf8')
  hash.end()
  return hash.read() as string
}

/**
 * @return hexadecimal SHA-1 hash
 */
function blobHashFromBuffer(buffer: Buffer): string {
  const hash = createBlobHash(buffer.byteLength)
  hash.update(buffer)
  hash.end()
  return hash.read() as string
}

/**
 * @param stream the interface, not the class: what a
 *        caller has is often whatever its storage handed it
 * @return hexadecimal SHA-1 hash
 */
async function blobHashFromStream(
  byteLength: number,
  stream: NodeJS.ReadableStream
): Promise<string> {
  const hash = createBlobHash(byteLength)
  // pipeline ends the hash stream, which flushes the digest to its readable
  // side. Ending it again here would emit ERR_STREAM_ALREADY_FINISHED.
  await pipeline(stream, hash)
  return hash.read() as string
}

/**
 * @return hexadecimal SHA-1 hash
 */
async function blobHashFromFile(pathname: string): Promise<string> {
  // A file can be tens of megabytes, so the content is streamed rather than
  // read into memory. The header needs the byte length up front, hence the stat.
  const { size } = await fs.promises.stat(pathname)
  return await blobHashFromStream(size, fs.createReadStream(pathname))
}

/**
 * @return the string length, or null when the content
 *         is not editable text
 */
async function getStringLengthOfFile(
  byteLength: number,
  pathname: string
): Promise<number | null> {
  // We have to read the file into memory to get its UTF-8 length, so don't
  // bother for files that are too large for us to edit anyway.
  if (byteLength > Blob.MAX_EDITABLE_BYTE_LENGTH_BOUND) {
    return null
  }

  return getStringLengthOfBuffer(await fs.promises.readFile(pathname))
}

/**
 * The blob a local file amounts to: the hash its content is addressed by, its
 * byte length, and the string length, left off when the content is not editable
 * text.
 */
async function blobForFile(pathname: string): Promise<Blob> {
  const { size: byteLength } = await fs.promises.stat(pathname)
  const [hash, stringLength] = await Promise.all([
    blobHashFromStream(byteLength, fs.createReadStream(pathname)),
    getStringLengthOfFile(byteLength, pathname),
  ])
  return new Blob(hash, byteLength, stringLength ?? undefined)
}

export {
  blobHashFromString,
  blobHashFromBuffer,
  blobHashFromStream,
  blobHashFromFile,
  getStringLengthOfBuffer,
  getStringLengthOfFile,
  blobForFile,
}
