import { z } from 'zod'

/**
 * Zod schema for a required date field.
 *
 * Accepts a `Date` object or an ISO 8601 datetime string and returns a `Date`.
 * Rejects `null`, `undefined`, and empty strings so that missing required
 * fields produce a validation error rather than silently coercing to the Unix
 * epoch (`new Date(null) === new Date(0)`).
 */
export const datetimeFromISOSchema = z.preprocess(
  v => (v === '' || v == null ? undefined : v),
  z.union([z.date(), z.iso.datetime().transform(value => new Date(value))])
)

/**
 * Zod schema for a nullable date field.
 *
 * Accepts a `Date` object or an ISO 8601 datetime string and returns a `Date`.
 * Coerces `null`, `undefined`, and empty strings to `null`, making this
 * suitable for optional date fields where absence should be represented
 * explicitly as `null` rather than omitted entirely.
 */
export const nullableDatetimeFromISOSchema = z.preprocess(
  v => (v === '' || v == null ? null : v),
  z.union([
    z.null(),
    z.date(),
    z.iso.datetime().transform(value => new Date(value)),
  ])
)
