// The subclasses extend FileData, so everything in this family imports from
// here and never from ./file_data.ts directly: that way FileData always
// finishes loading before any subclass does.
import FileData from './file_data.ts'
import BinaryFileData from './binary_file_data.ts'
import HashFileData from './hash_file_data.ts'
import HollowBinaryFileData from './hollow_binary_file_data.ts'
import HollowStringFileData from './hollow_string_file_data.ts'
import LazyStringFileData from './lazy_string_file_data.ts'
import StringFileData from './string_file_data.ts'

export {
  FileData,
  BinaryFileData,
  HashFileData,
  HollowBinaryFileData,
  HollowStringFileData,
  LazyStringFileData,
  StringFileData,
}
