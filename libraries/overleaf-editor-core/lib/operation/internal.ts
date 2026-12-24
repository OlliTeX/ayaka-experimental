// The subclasses extend Operation, so everything in this family imports from
// here and never from ./operation.ts directly: that way Operation always
// finishes loading before any subclass does.
import Operation from './operation.ts'
import NoOperation from './no_operation.ts'
import AddFileOperation from './add_file_operation.ts'
import MoveFileOperation from './move_file_operation.ts'
import EditFileOperation from './edit_file_operation.ts'
import SetFileMetadataOperation from './set_file_metadata_operation.ts'

export {
  Operation,
  NoOperation,
  AddFileOperation,
  MoveFileOperation,
  EditFileOperation,
  SetFileMetadataOperation,
}
