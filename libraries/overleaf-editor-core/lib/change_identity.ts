import { EDITOR_ORIGIN_KIND } from './origin/index.ts'
import type { RawChange } from './types.ts'

export type EditorChangeIdentity = {
  historyClientId: string
  author: string | null
  timestamp: number
}

/**
 * The identity of a change an editor client submitted. history-v1 uses it to
 * recognise a resend, and the client to recognise its own change coming back on
 * the change stream. Both must compare exactly these fields, or a change is
 * silently applied twice or dropped. The fields are the ones a rebase leaves
 * alone, and each rules out a different false match:
 *
 * - origin kind: keeps out other writers, such as Dropbox sync or a resync.
 * - historyClientId: separates editors sharing an author (two tabs, anonymous
 *   users) on the same millisecond.
 * - author: makes a forged historyClientId useless across accounts.
 * - timestamp: separates successive changes from one editor.
 */

/**
 * The identity of a raw change, or null if it is not an identifiable editor
 * change — another writer's, or one whose `historyClientId` was dropped when its
 * chunk was written.
 *
 * The timestamp is compared as a point in time rather than as a string, so that
 * two spellings of the same instant cannot read as different changes.
 */
function editorChangeIdentity(raw?: RawChange): EditorChangeIdentity | null {
  const origin = raw?.origin
  if (!origin || origin.kind !== EDITOR_ORIGIN_KIND) return null

  // Absent on a change nothing has to recognise again, and on one whose id was
  // dropped when its chunk was written. Neither is identifiable, and an absent id
  // must never read as a match.
  const { historyClientId } = origin
  if (!historyClientId) return null

  // real-time stamps exactly one author on every change it forwards, so
  // anything else did not come from this path.
  const authors = raw.v2Authors
  if (!Array.isArray(authors) || authors.length !== 1) return null

  const timestamp = new Date(raw.timestamp).getTime()
  if (Number.isNaN(timestamp)) return null

  return { historyClientId, author: authors[0] ?? null, timestamp }
}

/**
 * Build an identity from a client's own record of a change it submitted, for
 * comparing against what comes back from history.
 */
function editorChangeIdentityOf({
  historyClientId,
  author,
  timestamp,
}: {
  historyClientId: string
  author: string | null
  timestamp: Date
}): EditorChangeIdentity {
  return {
    historyClientId,
    author: author ?? null,
    timestamp: timestamp.getTime(),
  }
}

/**
 * Whether two identities name the same change. A null identity matches nothing,
 * including another null.
 */
function isSameEditorChange(
  a?: EditorChangeIdentity | null,
  b?: EditorChangeIdentity | null
): boolean {
  if (!a || !b) return false
  return (
    a.historyClientId === b.historyClientId &&
    a.author === b.author &&
    a.timestamp === b.timestamp
  )
}

/**
 * Whether a raw change is one a given writer placed.
 *
 * The counterpart of the above for writers that are not an editor client: an
 * integration that commits a batch on a user's behalf and then has to recognise
 * that batch coming back, because a lost response does not say whether the
 * commit landed and resubmitting one that did applies its removes twice.
 *
 * Compares the same three fields, and for the same reason -- a rebase rewrites
 * a change's operations but leaves its origin, authors and timestamp alone --
 * with the timestamp compared as a point in time rather than as a string, so
 * that two spellings of the same instant cannot read as different changes.
 */
function isChangeFrom(
  raw?: RawChange,
  expected?: { originKind: string; author: string; timestamp: Date }
): boolean {
  if (!raw || !expected) return false
  if (raw.origin?.kind !== expected.originKind) return false
  if (!Array.isArray(raw.v2Authors)) return false
  if (!raw.v2Authors.includes(expected.author)) return false
  const timestamp = new Date(raw.timestamp).getTime()
  if (Number.isNaN(timestamp)) return false
  return timestamp === expected.timestamp.getTime()
}

export {
  editorChangeIdentity,
  editorChangeIdentityOf,
  isSameEditorChange,
  isChangeFrom,
}
