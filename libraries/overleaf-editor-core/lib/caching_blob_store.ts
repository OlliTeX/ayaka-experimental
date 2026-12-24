import type Blob from './blob.ts'
import type { ReadWriteBlobStore } from './types.ts'

const DEFAULT_MAX_BYTES = 10 * 1024 * 1024

/**
 * Remembers the text read or written during one run, so a rebuilt commit doesn't
 * fetch the same docs again. Bounded, oldest first, as the process serves other
 * runs too.
 */
class CachingBlobStore implements ReadWriteBlobStore {
  private readonly inner: ReadWriteBlobStore
  private readonly maxBytes: number
  private readonly strings = new Map<string, string>()
  private bytes = 0

  constructor(
    inner: ReadWriteBlobStore,
    { maxBytes = DEFAULT_MAX_BYTES }: { maxBytes?: number } = {}
  ) {
    this.inner = inner
    this.maxBytes = maxBytes
  }

  async getString(hash: string): Promise<string> {
    const cached = this.strings.get(hash)
    if (cached != null) return cached
    const content = await this.inner.getString(hash)
    this.remember(hash, content)
    return content
  }

  async putString(content: string): Promise<Blob> {
    const blob = await this.inner.putString(content)
    this.remember(blob.getHash(), content)
    return blob
  }

  async getObject<T = unknown>(hash: string): Promise<T> {
    return await this.inner.getObject<T>(hash)
  }

  async putObject(obj: object): Promise<Blob> {
    return await this.inner.putObject(obj)
  }

  private remember(hash: string, content: string): void {
    if (this.strings.has(hash)) return
    const size = Buffer.byteLength(content)
    if (size > this.maxBytes) return
    this.strings.set(hash, content)
    this.bytes += size
    for (const [oldest, text] of this.strings) {
      if (this.bytes <= this.maxBytes) break
      this.strings.delete(oldest)
      this.bytes -= Buffer.byteLength(text)
    }
  }
}

export { CachingBlobStore }
