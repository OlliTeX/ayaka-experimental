import OError from '@overleaf/o-error'

class UnprocessableError extends OError {}

class ApplyError extends UnprocessableError {
  operation: unknown
  operand: unknown

  constructor(message: string, operation: unknown, operand: unknown) {
    super(message)
    this.operation = operation
    this.operand = operand
  }
}

class InvalidInsertionError extends UnprocessableError {
  str: string
  operation: unknown

  constructor(str: string, operation?: unknown) {
    super('inserted text contains non BMP characters')
    this.str = str
    this.operation = operation
  }
}

class TooLongError extends UnprocessableError {
  operation: unknown
  resultLength: number

  constructor(operation: unknown, resultLength: number) {
    super('resulting string would be too long', { resultLength })
    this.operation = operation
    this.resultLength = resultLength
  }
}

/**
 * A restore whose operations will not fit in one change, even with every file it
 * can express by hash expressed that way.
 */
class RestoreTooLargeError extends UnprocessableError {}

/** A sync that won't fit in one change, even with every edit by hash. */
class SyncTooLargeError extends UnprocessableError {}

/** A sync that takes the project past its file cap, or grows one past it. */
class SyncTooManyFilesError extends UnprocessableError {}

/** A sync that puts a file and a folder at `info.pathname`. */
class SyncPathConflictError extends UnprocessableError {}

/** A sync writing to `info.pathname`, which a project may not hold. */
class SyncBadPathnameError extends UnprocessableError {}

export {
  UnprocessableError,
  ApplyError,
  InvalidInsertionError,
  RestoreTooLargeError,
  SyncBadPathnameError,
  SyncPathConflictError,
  SyncTooLargeError,
  SyncTooManyFilesError,
  TooLongError,
}
