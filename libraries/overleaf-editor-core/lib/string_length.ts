/**
 * Whether content counts as editable text, and how long it is as a string.
 *
 * Works from bytes the caller already has, so it runs in a browser too. The
 * rest of what history needs before it can store content, which reads files
 * and hashes them, is in lib/blob_utils.ts.
 */

import TextOperation from './operation/text_operation.ts'
import { containsNonBmpChars } from './util.ts'

/**
 * The rule that decides whether the content of a blob counts as editable text,
 * and if so what string length to record on the {@link Blob}.
 *
 * @return the string length, or null when the content is not
 *         editable text
 */
export function getStringLengthOfBuffer(bytes: Uint8Array): number | null {
  let data
  try {
    // The decoder is the validator: a browser has neither Buffer nor the native
    // one, and the rule has to be the same in both.
    data = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes
    )
  } catch {
    return null
  }
  if (data.length > TextOperation.MAX_STRING_LENGTH) return null
  // We cannot edit files containing non-BMP or null characters.
  if (containsNonBmpChars(data)) return null
  if (data.indexOf('\x00') !== -1) return null
  return data.length
}
