import type { RawCommentResolvedState } from './types.ts'

/**
 * Who resolved a comment, and when. Same shape as tracked-change metadata.
 */
export type CommentResolution = { userId: string; ts: Date }

/**
 * The resolved state of a comment:
 *
 * - `false`: open
 * - `true`: resolved, resolver and time unknown (the old format)
 * - `{ userId, ts }`: resolved by `userId` at `ts`
 *
 * Never compare two of these with `===`; use {@link resolvedStatesEqual}.
 */
export type CommentResolvedState = boolean | CommentResolution

type AnyResolvedState =
  | CommentResolvedState
  | RawCommentResolvedState
  | null
  | undefined

export function isResolved(value: AnyResolvedState): boolean {
  return Boolean(value)
}

/**
 * Whether the value is the old format: resolved, with no resolver or time.
 */
export function isLegacyResolved(value: AnyResolvedState): value is true {
  return value === true
}

export function resolvedBy(value: AnyResolvedState): string | null {
  if (value && typeof value === 'object') {
    return value.userId
  }
  return null
}

export function resolvedAt(value: AnyResolvedState): Date | null {
  if (value && typeof value === 'object') {
    return value.ts instanceof Date ? value.ts : new Date(value.ts)
  }
  return null
}

export function resolvedStateFromRaw(
  raw: RawCommentResolvedState | undefined
): CommentResolvedState {
  if (raw && typeof raw === 'object') {
    return { userId: raw.userId, ts: new Date(raw.ts) }
  }
  return Boolean(raw)
}

export function resolvedStateToRaw(
  value: CommentResolvedState
): RawCommentResolvedState {
  if (value && typeof value === 'object') {
    return { userId: value.userId, ts: value.ts.toISOString() }
  }
  return Boolean(value)
}

/**
 * Whether two resolved states are the same value. Objects are equal when both
 * the resolver and the timestamp match.
 */
export function resolvedStatesEqual(
  a: AnyResolvedState,
  b: AnyResolvedState
): boolean {
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object') {
      return false
    }
    return (
      a.userId === b.userId &&
      resolvedAt(a)!.getTime() === resolvedAt(b)!.getTime()
    )
  }
  if (b && typeof b === 'object') {
    return false
  }
  return Boolean(a) === Boolean(b)
}

/**
 * Pick one of two resolutions deterministically, so that both sides of a
 * concurrent resolve converge. The earlier timestamp wins, ties go to the
 * smaller user id, and a resolution with metadata beats the old-format `true`.
 *
 * @returns 'a' or 'b'
 */
export function pickResolution(
  a: CommentResolvedState,
  b: CommentResolvedState
): 'a' | 'b' {
  const aAt = resolvedAt(a)
  const bAt = resolvedAt(b)
  if (aAt == null || bAt == null) {
    return aAt != null ? 'a' : 'b'
  }
  if (aAt.getTime() !== bAt.getTime()) {
    return aAt.getTime() < bAt.getTime() ? 'a' : 'b'
  }
  return resolvedBy(a)! <= resolvedBy(b)! ? 'a' : 'b'
}
