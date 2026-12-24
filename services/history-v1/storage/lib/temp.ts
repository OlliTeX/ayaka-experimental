/*
 * Taken from renderer/app/helpers/temp.js with minor cosmetic changes.
 * Promisify the temp package. The temp package provides a 'track' feature
 * that automatically cleans up temp files at process exit, but that is not
 * very useful. They also provide a method to trigger cleanup, but that is not
 * safe for concurrent use. So, we use a disposer to unlink the file.
 */

// FIXME: use util.promisify or fs.promises instead of bluebird's promisifyAll, which removes the casts below
import BPromise from 'bluebird'
import fsCallbacks from 'node:fs'
import tempCallbacks from 'temp'

type Affixes = string | { prefix?: string; suffix?: string; dir?: string }
type OpenFileInfo = { path: string; fd: number }

const temp = BPromise.promisifyAll(tempCallbacks) as unknown as {
  openAsync(affixes?: Affixes): BPromise<OpenFileInfo>
}
const fs = BPromise.promisifyAll(fsCallbacks) as unknown as {
  closeAsync(fd: number): BPromise<void>
  unlinkAsync(path: string): BPromise<void>
}

export const open = function (affixes?: Affixes) {
  return temp.openAsync(affixes).disposer(function (fileInfo: OpenFileInfo) {
    fs.closeAsync(fileInfo.fd)
      .then(() => {
        return fs.unlinkAsync(fileInfo.path)
      })
      .catch(function (err: NodeJS.ErrnoException) {
        if (err.code !== 'ENOENT') {
          throw err
        }
      })
  })
}
