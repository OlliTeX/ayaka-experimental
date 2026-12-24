import { Operation } from './internal.ts'
import type Snapshot from '../snapshot.ts'

/**
 * Moves or removes a file from a project.
 */
class MoveFileOperation extends Operation {
  pathname: string
  newPathname: string

  constructor(pathname: string, newPathname: string) {
    super()
    this.pathname = pathname
    this.newPathname = newPathname
  }

  /**
   * @inheritdoc
   */
  toRaw() {
    return {
      pathname: this.pathname,
      newPathname: this.newPathname,
    }
  }

  getPathname() {
    return this.pathname
  }

  getNewPathname() {
    return this.newPathname
  }

  /**
   * @inheritdoc
   *
   * A removal moves the file to the empty pathname, which is not one.
   */
  getPathnames() {
    if (this.isRemoveFile()) {
      return [this.pathname]
    }
    return [this.pathname, this.newPathname]
  }

  /**
   * Whether this operation is a MoveFile operation that deletes the file.
   */
  isRemoveFile(): boolean {
    return this.getNewPathname() === ''
  }

  /**
   * @inheritdoc
   */
  applyTo(snapshot: Snapshot) {
    snapshot.moveFile(this.getPathname(), this.getNewPathname())
  }
}

export default MoveFileOperation
