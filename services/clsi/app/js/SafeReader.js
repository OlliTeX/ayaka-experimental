import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import Path from 'node:path'
import { callbackify as callbackifyOne } from 'node:util'

// the compile can leave symlinks, FIFOs etc. in the compile dir: read only regular files
const OPEN_FLAGS =
  fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK

// `relPath` beneath the trusted `root`, or null if a directory on the way is
// missing or not a real one (O_NOFOLLOW only covers the last component).  No
// compile runs while the CLSI reads or writes its files, so checking before
// the open is enough.
async function resolveBeneath(root, relPath) {
  const parts = Path.normalize(relPath).split('/')
  if (Path.isAbsolute(relPath) || parts[0] === '..') {
    throw new Error('path is outside root directory')
  }
  let directory = root
  for (const part of parts.slice(0, -1)) {
    directory = Path.join(directory, part)
    let stats
    try {
      stats = await fsPromises.lstat(directory)
    } catch (err) {
      if (err.code === 'ENOENT') {
        return null
      }
      throw err
    }
    if (!stats.isDirectory()) {
      return null
    }
  }
  return Path.join(directory, parts[parts.length - 1])
}

// call fn(fileHandle, stats) with `relPath` beneath `root` open, closing it
// however fn ends; a missing file or anything but a regular file reads as
// empty
async function withFile(root, relPath, fn) {
  const file = await resolveBeneath(root, relPath)
  if (file === null) {
    return { result: '', bytesRead: 0 }
  }
  let fileHandle
  try {
    fileHandle = await fsPromises.open(file, OPEN_FLAGS)
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ELOOP') {
      return { result: '', bytesRead: 0 }
    }
    throw err
  }
  try {
    const stats = await fileHandle.stat()
    if (!stats.isFile()) {
      return { result: '', bytesRead: 0 }
    }
    return await fn(fileHandle, stats)
  } finally {
    await fileHandle.close()
  }
}

// safely read up to size bytes from a file and return result as a string
async function readFile(root, relPath, size, encoding) {
  return await withFile(root, relPath, async (fileHandle, stats) => {
    const buffer = Buffer.alloc(Math.min(size, stats.size))
    const { bytesRead } = await fileHandle.read(buffer, 0, buffer.length, 0)
    return { result: buffer.toString(encoding, 0, bytesRead), bytesRead }
  })
}

// safely read up to size bytes from the end of a file and return result as
// a string
async function readFileTail(root, relPath, size, encoding) {
  return await withFile(root, relPath, async (fileHandle, stats) => {
    const length = Math.min(size, stats.size)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await fileHandle.read(
      buffer,
      0,
      length,
      stats.size - length
    )
    return { result: buffer.toString(encoding, 0, bytesRead), bytesRead }
  })
}

// callback(err, result, bytesRead) for the existing callers; unlike
// callbackifyMultiResult, a callback that throws is not called again with
// its own error
function callbackify(fn) {
  return function (...args) {
    const callback = args.pop()
    fn(...args).then(
      ({ result, bytesRead }) => callback(null, result, bytesRead),
      err => callback(err)
    )
  }
}

export default {
  readFile: callbackify(readFile),
  readFileTail: callbackify(readFileTail),
  // util.callbackify calls back on the next tick, so a callback that throws
  // is not called again either
  resolveBeneath: callbackifyOne(resolveBeneath),
  promises: { readFile, readFileTail, resolveBeneath },
}
