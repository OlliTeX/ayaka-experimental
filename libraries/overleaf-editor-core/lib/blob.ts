import check from 'check-types'
import OError from '@overleaf/o-error'
import TextOperation from './operation/text_operation.ts'

const { assert } = check

class NotFoundError extends OError {
  hash: string

  constructor(hash: string) {
    super(`blob ${hash} not found`, { hash })
    this.hash = hash
  }
}

/**
 * Metadata record for the content of a file.
 */
export type RawBlob = {
  hash: string
  byteLength: number
  stringLength?: number
}

class Blob {
  hash!: string
  byteLength!: number
  stringLength: number | undefined

  static HEX_HASH_RX_STRING = '^[0-9a-f]{40,40}$'
  static HEX_HASH_RX = new RegExp(Blob.HEX_HASH_RX_STRING)

  /**
   * Size of the largest file that we'll read to determine whether we can edit it
   * or not, in bytes. The final decision on whether a file is editable or not is
   * based on the number of characters it contains, but we need to read the file
   * in to determine that; so it is useful to have an upper bound on the byte
   * length of a file that might be editable.
   *
   * The reason for the factor of 3 is as follows. We cannot currently edit files
   * that contain characters outside of the basic multilingual plane, so we're
   * limited to characters that can be represented in a single, two-byte UCS-2
   * code unit. Encoding the largest such value, 0xFFFF (which is not actually
   * a valid character), takes three bytes in UTF-8: 0xEF 0xBF 0xBF. A file
   * composed entirely of three-byte UTF-8 codepoints is the worst case; in
   * practice, this is a very conservative upper bound.
   */
  static MAX_EDITABLE_BYTE_LENGTH_BOUND: number =
    3 * TextOperation.MAX_STRING_LENGTH

  /**
   * The hash of empty content, which is the same for every project.
   *
   * git's hash of an empty blob, as `blobHashFromString` computes it: it is a property of the
   * content rather than of anything stored, so it can be recognised without looking
   * anything up. `File.EMPTY_FILE_HASH` is the same value under the name a file's
   * content goes by.
   */
  static EMPTY_HASH: string = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391'

  static NotFoundError = NotFoundError

  constructor(hash: string, byteLength: number, stringLength?: number) {
    this.setHash(hash)
    this.setByteLength(byteLength)
    this.setStringLength(stringLength)
  }

  static fromRaw(raw: RawBlob | null | undefined): Blob | null {
    if (raw) {
      return new Blob(raw.hash, raw.byteLength, raw.stringLength)
    }
    return null
  }

  toRaw(): RawBlob {
    return {
      hash: this.hash,
      byteLength: this.byteLength,
      stringLength: this.stringLength,
    }
  }

  /**
   * Hex hash.
   */
  getHash(): string {
    return this.hash
  }

  setHash(hash: string) {
    assert.match(hash, Blob.HEX_HASH_RX, 'bad hash')
    this.hash = hash
  }

  /**
   * Length of the blob in bytes.
   */
  getByteLength(): number {
    return this.byteLength
  }

  setByteLength(byteLength: number) {
    assert.integer(byteLength, 'bad byteLength')
    this.byteLength = byteLength
  }

  /**
   * Utf-8 length of the blob content, if it appears to be valid UTF-8.
   */
  getStringLength(): number | undefined {
    return this.stringLength
  }

  setStringLength(stringLength: number | undefined) {
    assert.maybe.integer(stringLength, 'bad stringLength')
    this.stringLength = stringLength
  }
}

export default Blob
