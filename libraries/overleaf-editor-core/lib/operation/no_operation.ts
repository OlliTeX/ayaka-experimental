import { Operation } from './internal.ts'

/**
 * An explicit no-operation.
 *
 * There are several no-ops, such as moving a file to itself, but it's useful
 * to have a generic no-op as well.
 */
class NoOperation extends Operation {
  /**
   * @inheritdoc
   */
  isNoOp() {
    return true
  }
}

Operation.NO_OP = new NoOperation()

export default NoOperation
