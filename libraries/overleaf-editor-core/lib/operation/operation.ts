import _ from 'lodash'
import check from 'check-types'
import EditOperationTransformer from './edit_operation_transformer.ts'
import {
  NoOperation,
  AddFileOperation,
  MoveFileOperation,
  EditFileOperation,
  SetFileMetadataOperation,
} from './internal.ts'
import type {
  BlobStore,
  FileMetadata,
  ReadonlyBlobStore,
  RawOperation,
} from '../types.ts'
import type File from '../file.ts'
import type EditOperation from './edit_operation.ts'
import type Snapshot from '../snapshot.ts'

const { assert } = check

type AddFile = InstanceType<typeof AddFileOperation>
type MoveFile = InstanceType<typeof MoveFileOperation>
type EditFile = InstanceType<typeof EditFileOperation>
type SetFileMetadata = InstanceType<typeof SetFileMetadataOperation>

/**
 * An `Operation` changes a `Snapshot` when it is applied. See the
 * {@tutorial OT} tutorial for background.
 */
class Operation {
  // Set by ./no_operation.ts
  static NO_OP: NoOperation

  /**
   * Deserialize an Operation.
   *
   * @return one of the subclasses
   */
  static fromRaw(raw: RawOperation): Operation {
    if ('file' in raw) {
      return AddFileOperation.fromRaw(
        raw as Parameters<typeof AddFileOperation.fromRaw>[0]
      )
    }
    if (
      'textOperation' in raw ||
      'commentId' in raw ||
      'deleteComment' in raw ||
      'noOp' in raw
    ) {
      return EditFileOperation.fromRaw(
        raw as Parameters<typeof EditFileOperation.fromRaw>[0]
      )
    }
    if ('newPathname' in raw) {
      return new MoveFileOperation(raw.pathname, raw.newPathname)
    }
    if ('metadata' in raw) {
      return new SetFileMetadataOperation(raw.pathname, raw.metadata)
    }
    if (_.isEmpty(raw)) {
      return new NoOperation()
    }
    throw new Error('invalid raw operation ' + JSON.stringify(raw))
  }

  /**
   * Serialize an Operation.
   */
  toRaw(): RawOperation {
    return {}
  }

  /**
   * Whether this operation does nothing when applied.
   */
  isNoOp(): boolean {
    return false
  }

  /**
   * If this Operation references blob hashes, add them to the given Set.
   */
  findBlobHashes(blobHashes: Set<string>) {}

  /**
   * The pathnames this Operation touches, if any.
   */
  getPathnames(): string[] {
    return []
  }

  /**
   * If this operation references any files, load the files.
   *
   * @param kind see {File#load}
   */
  async loadFiles(kind: string, blobStore: ReadonlyBlobStore): Promise<void> {}

  /**
   * Return a version of this operation that is suitable for long term storage.
   * In most cases, we just need to convert the operation to raw form, but if
   * the operation involves File objects, we may need to store their content.
   */
  async store(blobStore: BlobStore): Promise<RawOperation> {
    return this.toRaw()
  }

  /**
   * Apply this Operation to a snapshot.
   *
   * The snapshot is modified in place.
   */
  applyTo(snapshot: Snapshot) {
    assert.object(snapshot, 'bad snapshot')
  }

  /**
   * Whether this operation can be composed with another operation to produce a
   * single operation of the same type as this one, while keeping the composed
   * operation small and logical enough to be used in the undo stack.
   */
  canBeComposedWithForUndo(other: Operation): boolean {
    return false
  }

  /**
   * Whether this operation can be composed with another operation to produce a
   * single operation of the same type as this one.
   *
   * TODO Moves can be composed. For example, if you rename a to b and then decide
   * shortly after that actually you want to call it c, we could compose the two
   * to get a -> c). Edits can also be composed --- see rules in TextOperation.
   * We also need to consider the Change --- we will need to consider both time
   * and author(s) when composing changes. I guess that AddFile can also be
   * composed in some cases --- if you upload a file and then decide it was the
   * wrong one and upload a new one, we could drop the one in the middle, but
   * that seems like a pretty rare case.
   */
  canBeComposedWith(other: Operation): boolean {
    return false
  }

  /**
   * Compose this operation with another operation to produce a single operation
   * of the same type as this one.
   */
  compose(other: Operation): Operation {
    throw new Error('not implemented')
  }

  /**
   * Transform takes two operations A and B that happened concurrently and
   * produces two operations A' and B' (in an array) such that
   * `apply(apply(S, A), B') = apply(apply(S, B), A')`.
   *
   * That is, if one client applies A and then B', they get the same result as
   * another client who applies B and then A'.
   *
   * @return operations `[a', b']`
   */
  static transform(a: Operation, b: Operation): Operation[] {
    if (a.isNoOp() || b.isNoOp()) return [a, b]

    const bIsAddFile = b instanceof AddFileOperation
    const bIsEditFile = b instanceof EditFileOperation
    const bIsMoveFile = b instanceof MoveFileOperation
    const bIsSetFileMetadata = b instanceof SetFileMetadataOperation

    if (a instanceof AddFileOperation) {
      if (bIsAddFile) return transformAddFileAddFile(a, b)
      if (bIsMoveFile) return transformAddFileMoveFile(a, b)
      if (bIsEditFile) return transformAddFileEditFile(a, b)
      if (bIsSetFileMetadata) return transformAddFileSetFileMetadata(a, b)
      throw new Error('bad op b')
    }
    if (a instanceof MoveFileOperation) {
      if (bIsAddFile) return transformAddFileMoveFile(b, a).reverse()
      if (bIsMoveFile) return transformMoveFileMoveFile(a, b)
      if (bIsEditFile) return transformMoveFileEditFile(a, b)
      if (bIsSetFileMetadata) return transformMoveFileSetFileMetadata(a, b)
      throw new Error('bad op b')
    }
    if (a instanceof EditFileOperation) {
      if (bIsAddFile) return transformAddFileEditFile(b, a).reverse()
      if (bIsMoveFile) return transformMoveFileEditFile(b, a).reverse()
      if (bIsEditFile) return transformEditFileEditFile(a, b)
      if (bIsSetFileMetadata) return transformEditFileSetFileMetadata(a, b)
      throw new Error('bad op b')
    }
    if (a instanceof SetFileMetadataOperation) {
      if (bIsAddFile) return transformAddFileSetFileMetadata(b, a).reverse()
      if (bIsMoveFile) return transformMoveFileSetFileMetadata(b, a).reverse()
      if (bIsEditFile) return transformEditFileSetFileMetadata(b, a).reverse()
      if (bIsSetFileMetadata) return transformSetFileMetadatas(a, b)
      throw new Error('bad op b')
    }
    throw new Error('bad op a')
  }

  /**
   * Transform each operation in `a` by each operation in `b` and save the primed
   * operations in place.
   *
   * @param as - modified in place
   * @param bs - modified in place
   */
  static transformMultiple(as: Array<Operation>, bs: Array<Operation>) {
    for (let i = 0; i < as.length; ++i) {
      for (let j = 0; j < bs.length; ++j) {
        const primes = Operation.transform(as[i], bs[j])
        as[i] = primes[0]
        bs[j] = primes[1]
      }
    }
  }

  static addFile(pathname: string, file: File): AddFile {
    return new AddFileOperation(pathname, file)
  }

  static editFile(pathname: string, editOperation: EditOperation): EditFile {
    return new EditFileOperation(pathname, editOperation)
  }

  static moveFile(pathname: string, newPathname: string): MoveFile {
    return new MoveFileOperation(pathname, newPathname)
  }

  static removeFile(pathname: string): MoveFile {
    return new MoveFileOperation(pathname, '')
  }

  static setFileMetadata(
    pathname: string,
    metadata: FileMetadata
  ): SetFileMetadata {
    return new SetFileMetadataOperation(pathname, metadata)
  }
}

//
// Transform
//
// The way to read these transform functions is that
// 1. return_value[0] is the op to be applied after arguments[1], and
// 2. return_value[1] is the op to be applied after arguments[0],
// in order to arrive at the same project state.
//

function transformAddFileAddFile(add1: AddFile, add2: AddFile): Operation[] {
  if (add1.getPathname() === add2.getPathname()) {
    return [Operation.NO_OP, add2] // add2 wins
  }

  return [add1, add2]
}

function transformAddFileMoveFile(add: AddFile, move: MoveFile): Operation[] {
  function relocateAddFile() {
    return new AddFileOperation(move.getNewPathname(), add.getFile().clone())
  }

  if (add.getPathname() === move.getPathname()) {
    if (move.isRemoveFile()) {
      return [add, Operation.NO_OP]
    }
    return [
      relocateAddFile(),
      new MoveFileOperation(add.getPathname(), move.getNewPathname()),
    ]
  }

  if (add.getPathname() === move.getNewPathname()) {
    return [relocateAddFile(), new MoveFileOperation(move.getPathname(), '')]
  }

  return [add, move]
}

function transformAddFileEditFile(add: AddFile, edit: EditFile): Operation[] {
  if (add.getPathname() === edit.getPathname()) {
    return [add, Operation.NO_OP] // the add wins
  }

  return [add, edit]
}

function transformAddFileSetFileMetadata(
  add: AddFile,
  set: SetFileMetadata
): Operation[] {
  if (add.getPathname() === set.getPathname()) {
    const newFile = add.getFile().clone()
    newFile.setMetadata(set.getMetadata())
    return [new AddFileOperation(add.getPathname(), newFile), set]
  }

  return [add, set]
}

//
// This is one of the trickier ones. There are 15 possible equivalence
// relationships between our four variables:
//
// path1, newPath1, path2, newPath2    --- "same move" (all equal)
//
// path1, newPath1, path2 | newPath2   --- "no-ops" (1)
// path1, newPath1, newPath2 | path2   --- "no-ops" (1)
// path1, path2, newPath2 | newPath1   --- "no-ops" (2)
// newPath1, path2, newPath2 | path1   --- "no-ops" (2)
//
// path1, newPath1 | path2, newPath2   --- "no-ops" (1 and 2)
// path1, path2 | newPath1, newPath2   --- "same move"
// path1, newPath2 | newPath1, path2   --- "opposite moves"
//
// path1, newPath1 | path2 | newPath2  --- "no-ops" (1)
// path1, path2 | newPath1 | newPath2  --- "divergent moves"
// path1, newPath2 | newPath1 | path2  --- "transitive move"
// newPath1, path2 | path1 | newPath2  --- "transitive move"
// newPath1, newPath2 | path1 | path2  --- "convergent move"
// path2, newPath2 | path1 | newPath1  --- "no-ops" (2)
//
// path1 | newPath1 | path2 | newPath2 --- "no conflict"
//
function transformMoveFileMoveFile(
  move1: MoveFile,
  move2: MoveFile
): Operation[] {
  const path1 = move1.getPathname()
  const path2 = move2.getPathname()
  const newPath1 = move1.getNewPathname()
  const newPath2 = move2.getNewPathname()

  // the same move
  if (path1 === path2 && newPath1 === newPath2) {
    return [Operation.NO_OP, Operation.NO_OP]
  }

  // no-ops
  if (path1 === newPath1 && path2 === newPath2) {
    return [Operation.NO_OP, Operation.NO_OP]
  }
  if (path1 === newPath1) {
    return [Operation.NO_OP, move2]
  }
  if (path2 === newPath2) {
    return [move1, Operation.NO_OP]
  }

  // opposite moves (foo -> bar, bar -> foo)
  if (path1 === newPath2 && path2 === newPath1) {
    // We can't handle this very well: if we wanted move2 (say) to win, move2'
    // would have to be addFile(foo) with the content of bar, but we don't have
    // the content of bar available here. So, we just destroy both files.
    return [Operation.removeFile(path1), Operation.removeFile(path2)]
  }

  // divergent moves (foo -> bar, foo -> baz); convention: move2 wins, unless
  // one is a removal, which wins: the rename cannot win, because undoing the
  // removal would need foo's content
  if (path1 === path2 && move1.isRemoveFile()) {
    return [Operation.removeFile(newPath2), Operation.NO_OP]
  }
  if (path1 === path2 && move2.isRemoveFile()) {
    return [Operation.NO_OP, Operation.removeFile(newPath1)]
  }
  if (path1 === path2 && newPath1 !== newPath2) {
    return [Operation.NO_OP, Operation.moveFile(newPath1, newPath2)]
  }

  // convergent move (foo -> baz, bar -> baz); convention: move2 wins
  if (newPath1 === newPath2 && path1 !== path2) {
    return [Operation.removeFile(path1), move2]
  }

  // transitive move:
  //   1: foo -> baz, 2: bar -> foo (result: bar -> baz) or
  //   1: foo -> bar, 2: bar -> baz (result: foo -> baz)
  if (path1 === newPath2 && newPath1 !== path2) {
    return [
      Operation.moveFile(newPath2, newPath1),
      Operation.moveFile(path2, newPath1),
    ]
  }
  if (newPath1 === path2 && path1 !== newPath2) {
    return [
      Operation.moveFile(path1, newPath2),
      Operation.moveFile(newPath1, newPath2),
    ]
  }

  // no conflict
  return [move1, move2]
}

function transformMoveFileEditFile(
  move: MoveFile,
  edit: EditFile
): Operation[] {
  if (move.getPathname() === edit.getPathname()) {
    if (move.isRemoveFile()) {
      // let the remove win
      return [move, Operation.NO_OP]
    }
    return [
      move,
      Operation.editFile(move.getNewPathname(), edit.getOperation()),
    ]
  }

  if (move.getNewPathname() === edit.getPathname()) {
    // let the move win
    return [move, Operation.NO_OP]
  }

  return [move, edit]
}

function transformMoveFileSetFileMetadata(
  move: MoveFile,
  set: SetFileMetadata
): Operation[] {
  if (move.getPathname() === set.getPathname()) {
    return [
      move,
      Operation.setFileMetadata(move.getNewPathname(), set.getMetadata()),
    ]
  }
  // A: mv foo -> bar
  // B: set bar.x
  //
  // A': mv foo -> bar
  // B': nothing
  if (move.getNewPathname() === set.getPathname()) {
    return [move, Operation.NO_OP] // let the move win
  }
  return [move, set]
}

function transformEditFileEditFile(
  edit1: EditFile,
  edit2: EditFile
): Operation[] {
  if (edit1.getPathname() === edit2.getPathname()) {
    const primeOps = EditOperationTransformer.transform(
      edit1.getOperation(),
      edit2.getOperation()
    )
    return [
      Operation.editFile(edit1.getPathname(), primeOps[0]),
      Operation.editFile(edit2.getPathname(), primeOps[1]),
    ]
  }

  return [edit1, edit2]
}

function transformEditFileSetFileMetadata(
  edit: EditFile,
  set: SetFileMetadata
): Operation[] {
  // There is no conflict.
  return [edit, set]
}

function transformSetFileMetadatas(
  set1: SetFileMetadata,
  set2: SetFileMetadata
): Operation[] {
  if (set1.getPathname() === set2.getPathname()) {
    return [Operation.NO_OP, set2] // set2 wins
  }
  return [set1, set2]
}

export default Operation
