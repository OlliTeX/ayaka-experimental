import OError from '@overleaf/o-error'
import Blob from './blob.ts'

/**
 * The blob-reading logic shared by every blob store. Implementations provide
 * `fetchString` and `fetchBytes`.
 *
 * `getString` answers the empty hash without a lookup: its content is known,
 * and no blob has to be stored under it.
 */
class BlobStoreBase {
  /**
   * Fetch a blob's content as a string.
   *
   * @param hash hexadecimal SHA-1 hash
   */
  async getString(hash: string): Promise<string> {
    if (hash === Blob.EMPTY_HASH) {
      return ''
    }
    return await this.fetchString(hash)
  }

  /**
   * Fetch a blob holding JSON, gzipped or not, and deserialize it. Read as
   * bytes because some ranges blobs are stored gzipped and served without a
   * Content-Encoding, so decoding them as text would corrupt them.
   *
   * @param hash hexadecimal SHA-1 hash
   */
  async getObject<T>(hash: string): Promise<T> {
    const bytes = await this.fetchBytes(hash)
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as T
    } catch (parseError) {
      try {
        return JSON.parse(await this.#decompress(bytes)) as T
      } catch (_err) {
        throw new OError('blob is neither JSON nor gzipped JSON', {
          hash,
        }).withCause(parseError)
      }
    }
  }

  /**
   * Decompress gzipped bytes as text. Uses the Compression Streams API so it
   * also runs in the browser.
   */
  async #decompress(bytes: Uint8Array): Promise<string> {
    const gzipped = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
    return await new Response(
      gzipped.pipeThrough(new DecompressionStream('gzip'))
    ).text()
  }

  /**
   * Fetch a blob's content as a string from wherever this store keeps it.
   *
   * Called only for a hash that something needs to have stored, so an
   * implementation may treat a miss as an error.
   *
   * @abstract
   * @param hash hexadecimal SHA-1 hash
   */
  async fetchString(hash: string): Promise<string> {
    throw new Error(
      `${this.constructor.name} does not implement fetchString(hash)`
    )
  }

  /**
   * Fetch a blob's raw bytes. Don't implement this by re-encoding a decoded
   * string: getObject relies on it, and decoding corrupts gzipped blobs.
   *
   * @abstract
   * @param hash hexadecimal SHA-1 hash
   */
  async fetchBytes(hash: string): Promise<Uint8Array> {
    throw new Error(
      `${this.constructor.name} does not implement fetchBytes(hash)`
    )
  }
}

export default BlobStoreBase
