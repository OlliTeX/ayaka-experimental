import type FileData from '../file_data/index.ts'
import type { RawEditOperation } from '../types.ts'

class EditOperation {
  constructor() {
    if (this.constructor === EditOperation) {
      throw new Error('Cannot instantiate abstract class')
    }
  }

  /**
   * Converts operation into a JSON value.
   */
  toJSON(): RawEditOperation {
    throw new Error('Abstract method not implemented')
  }

  /**
   * @abstract
   */
  apply(fileData: FileData) {
    throw new Error('Abstract method not implemented')
  }

  /**
   * Determine the effect of this operation on the length of the text.
   *
   * NB: This is an Overleaf addition to the original OT system.
   *
   * @param length of the original string; non-negative
   * @return length of the new string; non-negative
   */
  applyToLength(length: number): number {
    return length
  }

  /**
   * Computes the inverse of an operation. The inverse of an operation is the
   * operation that reverts the effects of the operation, e.g. when you have an
   * operation 'insert("hello "); skip(6);' then the inverse is 'remove("hello ");
   * skip(6);'. The inverse should be used for implementing undo.
   */
  invert(previousState: FileData): EditOperation {
    throw new Error('Abstract method not implemented')
  }

  canBeComposedWith(other: EditOperation): boolean {
    return false
  }

  /**
   * When you use ctrl-z to undo your latest changes, you expect the program not
   * to undo every single keystroke but to undo your last sentence you wrote at
   * a stretch or the deletion you did by holding the backspace key down. This
   * This can be implemented by composing operations on the undo stack. This
   * method can help decide whether two operations should be composed. It
   * returns true if the operations are consecutive insert operations or both
   * operations delete text at the same position. You may want to include other
   * factors like the time since the last change in your decision.
   */
  canBeComposedWithForUndo(other: EditOperation) {
    return false
  }

  /**
   * Compose merges two consecutive operations into one operation, that
   * preserves the changes of both. Or, in other words, for each input string S
   * and a pair of consecutive operations A and B,
   * apply(apply(S, A), B) = apply(S, compose(A, B)) must hold.
   */
  compose(other: EditOperation): EditOperation {
    throw new Error('Abstract method not implemented')
  }
}

export default EditOperation
