const OError = require('@overleaf/o-error')
const { DuplicateCitationKeyError } = require('@overleaf/bibtex')

class NotFoundError extends OError {}
class OpRangeNotAvailableError extends OError {}
class ProjectStateChangedError extends OError {}
class DeleteMismatchError extends OError {}
class FileTooLargeError extends OError {}
// the text to replace occurs in the doc zero times, or more than once when
// only one occurrence may be replaced
class TextMatchError extends OError {
  /**
   * @param {number} matches
   * @param {number} edit - the index of the edit whose text doesn't match
   */
  constructor(matches, edit) {
    super('text to replace does not match exactly once', { matches, edit })
    this.matches = matches
    this.edit = edit
  }
}
// the doc is no longer at the version the caller read
class VersionMismatchError extends OError {
  /**
   * @param {number} currentVersion
   */
  constructor(currentVersion) {
    super('doc is not at the expected version', { currentVersion })
    this.currentVersion = currentVersion
  }
}
class OTTypeMismatchError extends OError {
  /**
   * @param {OTType} got
   * @param {OTType} want
   */
  constructor(got, want) {
    super('ot type mismatch', { got, want })
  }
}
// when the doc returned by web/API fails validation (e.g. missing/invalid fields)
class DocumentValidationError extends OError {}
class WebApiServerError extends OError {}

module.exports = {
  NotFoundError,
  OpRangeNotAvailableError,
  ProjectStateChangedError,
  DeleteMismatchError,
  FileTooLargeError,
  TextMatchError,
  VersionMismatchError,
  OTTypeMismatchError,
  DocumentValidationError,
  WebApiServerError,
  DuplicateCitationKeyError,
}
