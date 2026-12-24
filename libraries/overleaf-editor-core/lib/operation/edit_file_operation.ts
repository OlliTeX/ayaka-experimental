import { Operation } from './internal.ts'

import EditOperationBuilder from './edit_operation_builder.ts'
import type EditOperation from './edit_operation.ts'
import type { RawEditFileOperation } from '../types.ts'
import type Snapshot from '../snapshot.ts'

/**
 * Edit a file in place. It is a wrapper around a single EditOperation.
 */
class EditFileOperation extends Operation {
  pathname: string
  operation: EditOperation

  constructor(pathname: string, operation: EditOperation) {
    super()
    this.pathname = pathname
    this.operation = operation
  }

  /**
   * @inheritdoc
   */
  toRaw() {
    return {
      pathname: this.pathname,
      ...this.operation.toJSON(),
    }
  }

  /**
   * Deserialize an EditFileOperation.
   */
  static fromRaw(raw: RawEditFileOperation): EditFileOperation {
    return new EditFileOperation(
      raw.pathname,
      EditOperationBuilder.fromJSON(raw)
    )
  }

  getPathname() {
    return this.pathname
  }

  /** @inheritdoc */
  getPathnames() {
    return [this.pathname]
  }

  getOperation() {
    return this.operation
  }

  /**
   * @inheritdoc
   */
  applyTo(snapshot: Snapshot) {
    // TODO(das7pad): can we teach typescript our polymorphism?
    // @ts-ignore
    snapshot.editFile(this.pathname, this.operation)
  }

  /**
   * @inheritdoc
   */
  canBeComposedWithForUndo(other: Operation): boolean {
    return (
      this.canBeComposedWith(other) &&
      this.operation.canBeComposedWithForUndo(other.operation)
    )
  }

  /**
   * @inheritdoc
   */
  canBeComposedWith(other: Operation): other is EditFileOperation {
    // Ensure that other operation is an edit file operation
    if (!(other instanceof EditFileOperation)) return false
    // Ensure that both operations are editing the same file
    if (this.getPathname() !== other.getPathname()) return false

    return this.operation.canBeComposedWith(other.operation)
  }

  /**
   * @inheritdoc
   */
  compose(other: EditFileOperation) {
    return new EditFileOperation(
      this.pathname,
      this.operation.compose(other.operation)
    )
  }
}

export default EditFileOperation
