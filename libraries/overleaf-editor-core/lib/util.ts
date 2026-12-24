/*
 * Misc functions
 */

/**
 * @returns true if the given string contains non-BMP chars otherwise false
 */
export function containsNonBmpChars(str: string): boolean {
  // check for first (high) surrogate in a non-BMP character
  return /[\uD800-\uDBFF]/.test(str)
}

/**
 * The UTF-8 byte length of a string. `Buffer` is Node's and is not defined in the
 * browser, where this also runs.
 */
export function utf8ByteLength(str: string): number {
  if (typeof Buffer !== 'undefined') return Buffer.byteLength(str)
  return new TextEncoder().encode(str).length
}
