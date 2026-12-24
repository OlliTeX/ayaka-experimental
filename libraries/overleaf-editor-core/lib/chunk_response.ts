import check from 'check-types'
import Chunk from './chunk.ts'
import type { RawChunk } from './types.ts'

const { assert } = check

/**
 * The ChunkResponse allows for additional data to be sent back with the chunk
 * at present there are no extra data to send.
 */
class ChunkResponse {
  chunk: Chunk

  constructor(chunk: Chunk) {
    assert.instance(chunk, Chunk)
    this.chunk = chunk
  }

  toRaw(): { chunk: RawChunk } {
    return {
      chunk: this.chunk.toRaw(),
    }
  }

  static fromRaw(
    raw: { chunk: RawChunk } | null | undefined
  ): ChunkResponse | null {
    if (!raw) return null

    return new ChunkResponse(Chunk.fromRaw(raw.chunk))
  }

  getChunk(): Chunk {
    return this.chunk
  }
}

export default ChunkResponse
