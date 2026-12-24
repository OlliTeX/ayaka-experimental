// FIXME: replace bluebird with native promises
import BPromise from 'bluebird'
import Settings from '@overleaf/settings'
import fs from 'node:fs'
import path from 'node:path'
import OError from '@overleaf/o-error'
import objectPersistor from '@overleaf/object-persistor'
import assert from './assert.ts'
import { BlobStore } from './blob_store/index.ts'
import persistor from './persistor.ts'
import ProjectArchive from './project_archive.ts'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import * as temp from './temp.ts'
import type { Snapshot } from '@overleaf/editor-core'

const BUCKET = Settings.zipStore.bucket

function getZipKey(projectId: string, version: number): string {
  return path.join(
    projectKey.format(projectId),
    version.toString(),
    'project.zip'
  )
}

/**
 * Store a zip of a given version of a project in bucket.
 *
 * @class
 */
class ZipStore {
  declare static CreationError: typeof CreationError
  declare static UploadError: typeof UploadError

  /**
   * Generate signed link to access the zip file.
   */
  async getSignedUrl(projectId: string, version: number) {
    assert.projectId(projectId, 'bad projectId')
    assert.integer(version, 'bad version')

    const key = getZipKey(projectId, version)
    return await persistor.getRedirectUrl(BUCKET, key)
  }

  /**
   * Generate a zip of the given snapshot.
   */
  async storeZip(
    projectId: string,
    version: number,
    snapshot: Snapshot
  ): Promise<void> {
    assert.projectId(projectId, 'bad projectId')
    assert.integer(version, 'bad version')
    assert.object(snapshot, 'bad snapshot')

    const zipKey = getZipKey(projectId, version)

    if (await isZipPresent()) return

    await BPromise.using(
      temp.open('zip'),
      async (tempFileInfo: { path: string }) => {
        await zipSnapshot(tempFileInfo.path, snapshot)
        await uploadZip(tempFileInfo.path)
      }
    )

    // If the file is already there, we don't need to build the zip again. If we
    // just HEAD the file, there's a race condition, because the zip files
    // automatically expire. So, we try to copy the file from itself to itself,
    // and if it fails, we know the file didn't exist. If it succeeds, this has
    // the effect of re-extending its lifetime.
    async function isZipPresent() {
      try {
        await persistor.copyObject(BUCKET, zipKey, zipKey)
        return true
      } catch (error) {
        if (!(error instanceof objectPersistor.Errors.NotFoundError)) {
          console.error(
            'storeZip: isZipPresent: unexpected error (except in dev): %s',
            error
          )
        }
        return false
      }
    }

    async function zipSnapshot(tempPathname: string, snapshot: Snapshot) {
      const blobStore = new BlobStore(projectId)
      const zipTimeoutMs = Settings.zipStore.zipTimeoutMs
      const archive = new ProjectArchive(snapshot, zipTimeoutMs)
      try {
        await archive.writeZip(blobStore, tempPathname)
      } catch (err) {
        throw new ZipStore.CreationError(projectId, version).withCause(err)
      }
    }

    async function uploadZip(tempPathname: string) {
      const stream = fs.createReadStream(tempPathname)
      try {
        await persistor.sendStream(BUCKET, zipKey, stream, {
          contentType: 'application/zip',
        })
      } catch (err) {
        throw new ZipStore.UploadError(projectId, version).withCause(err)
      }
    }
  }
}

class CreationError extends OError {
  constructor(projectId: string, version: number) {
    super(`Zip creation failed for ${projectId} version ${version}`, {
      projectId,
      version,
    })
  }
}
ZipStore.CreationError = CreationError

class UploadError extends OError {
  constructor(projectId: string, version: number) {
    super(`Zip upload failed for ${projectId} version ${version}`, {
      projectId,
      version,
    })
  }
}
ZipStore.UploadError = UploadError

export default new ZipStore()
