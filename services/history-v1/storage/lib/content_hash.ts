import { createHash } from 'node:crypto'

/**
 * Compute a SHA-1 hash of the content
 *
 * This is used to validate incoming updates.
 */
export function getContentHash(content: string): string {
  const hash = createHash('sha-1')
  hash.update(content)
  return hash.digest('hex')
}
