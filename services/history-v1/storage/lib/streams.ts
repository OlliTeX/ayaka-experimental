/**
 * Promises are promises and streams are streams, and ne'er the twain shall
 * meet.
 * @module
 */

import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import { WritableBuffer } from '@overleaf/stream-utils'

/**
 * Create a promise for the result of reading a stream to a buffer.
 */
export async function readStreamToBuffer(
  readStream: NodeJS.ReadableStream
): Promise<Buffer> {
  const bufferStream = new WritableBuffer()
  await pipeline(readStream, bufferStream)
  return bufferStream.contents()
}

/**
 * Create a promise for the result of un-gzipping a stream to a buffer.
 */
export async function gunzipStreamToBuffer(
  readStream: NodeJS.ReadableStream
): Promise<Buffer> {
  const gunzip = zlib.createGunzip()
  const bufferStream = new WritableBuffer()
  await pipeline(readStream, gunzip, bufferStream)
  return bufferStream.contents()
}
