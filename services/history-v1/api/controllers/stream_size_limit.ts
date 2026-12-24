import stream from 'node:stream'

/**
 * Transform stream that stops passing bytes through after some threshold has
 * been reached.
 */
class StreamSizeLimit extends stream.Transform {
  maxSize: number
  accumulatedSize: number
  sizeLimitExceeded: boolean

  constructor(maxSize: number) {
    super()
    this.maxSize = maxSize
    this.accumulatedSize = 0
    this.sizeLimitExceeded = false
  }

  _transform(
    chunk: Buffer,
    encoding: BufferEncoding,
    cb: stream.TransformCallback
  ) {
    this.accumulatedSize += chunk.length
    if (this.accumulatedSize > this.maxSize) {
      this.sizeLimitExceeded = true
    } else {
      this.push(chunk)
    }
    cb()
  }
}

export default StreamSizeLimit
