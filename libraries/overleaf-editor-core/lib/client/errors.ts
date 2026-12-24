import OError from '@overleaf/o-error'

/** The requested version is outside the history that history-v1 still holds. */
export class VersionOutOfBoundsError extends OError {}

/** history-v1 recomputed a different hash for the blob we uploaded. */
export class BlobHashMismatchError extends OError {}

/** The blob is larger than history-v1 accepts. */
export class BlobTooLargeError extends OError {}

/** No blob with that hash exists in the project. */
export class BlobNotFoundError extends OError {}

/** More changes lie between the requested version and the head than can be read. */
export class ChangeWindowTooLongError extends OError {}

/**
 * history-v1 refused the commit itself; `info.httpStatus` says how, and the
 * cause holds its answer.
 */
export class CommitRejectedError extends OError {}

/**
 * The commit was rebuilt as many times as allowed without landing; the cause
 * is the last send's error.
 */
export class TooManyCommitAttemptsError extends OError {}

/** The caller's deadline passed before the commit landed. */
export class CommitDeadlineError extends OError {}

/** The requested version predates the current chunk, where this read stops. */
export class VersionOutsideCurrentChunkError extends OError {}
