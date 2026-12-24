import EditOperation from './edit_operation.ts'
import type { RawEditNoOperation } from '../types.ts'
import type StringFileData from '../file_data/string_file_data.ts'

class EditNoOperation extends EditOperation {
  /**
   * @inheritdoc
   */
  apply(fileData: StringFileData) {}

  /**
   * @inheritdoc
   */
  toJSON(): RawEditNoOperation {
    return {
      noOp: true,
    }
  }

  static fromJSON() {
    return new EditNoOperation()
  }
}

export default EditNoOperation
