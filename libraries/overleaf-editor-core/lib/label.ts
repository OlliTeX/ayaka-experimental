import check from 'check-types'
import type { RawLabel } from './types.ts'

const { assert } = check

/**
 * @classdesc
 * A user-configurable label that can be attached to a specific change. Labels
 * are not versioned, and they are not stored alongside the Changes in Chunks.
 * They are instead intended to provide external markers into the history of the
 * project.
 */
class Label {
  text: string
  authorId: number | null
  timestamp: Date
  version: number

  /**
   * @constructor
   */
  constructor(
    text: string,
    authorId: number | null,
    timestamp: Date,
    version: number
  ) {
    assert.string(text, 'bad text')
    assert.maybe.integer(authorId, 'bad author id')
    assert.date(timestamp, 'bad timestamp')
    assert.integer(version, 'bad version')

    this.text = text
    this.authorId = authorId
    this.timestamp = timestamp
    this.version = version
  }

  /**
   * Create a Label from its raw form.
   */
  static fromRaw(raw: RawLabel): Label {
    return new Label(
      raw.text,
      raw.authorId,
      new Date(raw.timestamp),
      raw.version
    )
  }

  /**
   * Convert the Label to raw form for transmission.
   */
  toRaw(): RawLabel {
    return {
      text: this.text,
      authorId: this.authorId,
      timestamp: this.timestamp.toISOString(),
      version: this.version,
    }
  }

  getText(): string {
    return this.text
  }

  /**
   * The ID of the author, if any. Note that we now require all saved versions to
   * have an author, but this was not always the case, so we have to allow nulls
   * here for historical reasons.
   */
  getAuthorId(): number | null | undefined {
    return this.authorId
  }

  getTimestamp(): Date {
    return this.timestamp
  }

  getVersion(): number {
    return this.version
  }
}

export default Label
