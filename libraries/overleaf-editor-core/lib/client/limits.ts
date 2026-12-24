/**
 * The bounds a writer committing to history-v1 works within.
 */

/**
 * The largest request body history-v1 parses.
 *
 * `express.json({ limit: '12MB' })` in services/history-v1/app.ts, where MB is
 * 1<<20 as the `bytes` package reads it. Anything larger is answered with a 413
 * before any handler sees it.
 */
export const MAX_REQUEST_BODY_BYTES = 12 * 1024 * 1024

/**
 * The most serialized changes one commit may carry. Retrying a 413 never
 * helps, so writers must stay under this. The margin covers the JSON array
 * syntax and growth from rebasing after the size was counted.
 */
export const MAX_CHANGES_BODY_BYTES = MAX_REQUEST_BODY_BYTES - 2 * 1024 * 1024

/**
 * How many times a writer tries to place one commit before giving up. Shared
 * by all writers so that none retries more persistently than the others.
 */
export const MAX_COMMIT_ATTEMPTS = 10

/**
 * How many files a writer sends to history-v1 at once. Each file is held from
 * fetch to blob upload, so this also bounds how much of a project is loaded.
 */
export const FILE_PIPELINE_CONCURRENCY = 5
