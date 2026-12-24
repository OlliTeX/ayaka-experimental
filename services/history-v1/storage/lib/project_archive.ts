import Archive from 'archiver'
import type { Readable } from 'node:stream'

// FIXME: replace bluebird with native promises
import BPromise from 'bluebird'
import type { BlobStore } from './blob_store/index.ts'
import fs from 'node:fs'
import { pipeline } from 'node:stream'
import * as core from '@overleaf/editor-core'

const Snapshot = core.Snapshot
import OError from '@overleaf/o-error'
import assert from './assert.ts'

// The maximum safe concurrency appears to be 1.
// https://github.com/overleaf/issues/issues/1909
const FETCH_CONCURRENCY = 1 // number of files to fetch at once

class DownloadError extends OError {
  constructor(hash: string | null | undefined) {
    super(`ProjectArchive: blob download failed: ${hash}`, { hash })
  }
}

class ArchiveTimeout extends OError {
  constructor() {
    super('ProjectArchive timed out')
  }
}

class MissingfileError extends OError {
  constructor() {
    super('ProjectArchive: attempting to look up a file that does not exist')
  }
}

class ProjectArchive {
  snapshot: core.Snapshot
  timeout: number

  static ArchiveTimeout = ArchiveTimeout
  static MissingfileError = MissingfileError
  static DownloadError = DownloadError

  /**
   * Writes the project snapshot to a zip file.
   *
   * @param timeout - in ms
   */
  constructor(snapshot: core.Snapshot, timeout: number) {
    assert.instance(snapshot, Snapshot)
    this.snapshot = snapshot
    this.timeout = timeout
  }

  /**
   * Write zip archive to the given file path.
   */
  writeZip(
    blobStore: Pick<BlobStore, 'getStream' | 'getString' | 'getObject'>,
    zipFilePath: string
  ): Promise<unknown> {
    const snapshot = this.snapshot
    const timeout = this.timeout

    const startTime = process.hrtime()
    const archive = Archive('zip')

    // Convert elapsed seconds and nanoseconds to milliseconds.
    function findElapsedMilliseconds() {
      const elapsed = process.hrtime(startTime)
      return elapsed[0] * 1e3 + elapsed[1] * 1e-6
    }

    function addFileToArchive(pathname: string) {
      if (findElapsedMilliseconds() > timeout) {
        throw new ProjectArchive.ArchiveTimeout()
      }

      const file = snapshot.getFile(pathname)
      if (!file) {
        throw new ProjectArchive.MissingfileError()
      }
      return file.load('eager', blobStore).then(function () {
        const content = file.getContent({ filterTrackedDeletes: true })
        if (content === null) {
          return streamFileToArchive(pathname, file).catch(function (
            err: Error
          ) {
            throw new ProjectArchive.DownloadError(file.getHash()).withCause(
              err
            )
          })
        } else {
          // FIXME: narrow content with a type check instead of casting
          // an eager load leaves only null (stored as a blob) or the string content
          archive.append(content as string, { name: pathname })
        }
      })
    }

    function streamFileToArchive(pathname: string, file: core.File) {
      return new BPromise(function (
        resolve: () => void,
        reject: (err: Error) => void
      ) {
        blobStore
          // FIXME: check getHash() for null instead of casting
          // a file without in-memory content is stored as a blob
          .getStream(file.getHash() as string)
          .then((stream: NodeJS.ReadableStream) => {
            stream.on('error', reject)
            stream.on('end', resolve)
            // FIXME: align the declared getStream() stream type with archiver instead of casting
            archive.append(stream as Readable, { name: pathname })
          })
          .catch(reject)
      })
    }

    const addFilesToArchiveAndFinalize = BPromise.map(
      snapshot.getFilePathnames(),
      addFileToArchive,
      { concurrency: FETCH_CONCURRENCY }
    ).then(function () {
      archive.finalize()
    })

    const streamArchiveToFile = new BPromise(function (
      resolve: () => void,
      reject: (err: Error) => void
    ) {
      const stream = fs.createWriteStream(zipFilePath)
      pipeline(archive, stream, function (err) {
        if (err) {
          reject(err)
        } else {
          resolve()
        }
      })
    })

    return BPromise.join(streamArchiveToFile, addFilesToArchiveAndFinalize)
  }
}

export default ProjectArchive
