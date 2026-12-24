import { expect } from 'chai'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import Stream from 'node:stream'
import { ObjectId } from 'mongodb'
import Settings from '@overleaf/settings'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import cleanup from './support/cleanup.js'
import { db } from '../../../../storage/lib/mongodb.ts'
import {
  backupPersistor,
  chunksBucket,
  projectBlobsBucket,
} from '../../../../storage/lib/backupPersistor.ts'
import { makeProjectKey } from '../../../../storage/lib/blob_store/index.ts'

const { deksBucket } = Settings.backupStore

async function runScript() {
  await promisify(execFile)(
    process.argv0,
    ['storage/scripts/delete_expired_project_backups.mjs'],
    {
      encoding: 'utf-8',
      timeout: 20 * 1000,
      env: {
        ...process.env,
        LOG_LEVEL: 'warn',
        // The script only runs in the dev env, point it at the test settings.
        NODE_ENV: 'development',
        OVERLEAF_CONFIG: new URL(
          '../../../../config/settings.test.cjs',
          import.meta.url
        ).pathname,
        MIN_SOFT_DELETION_PERIOD_DAYS: '0',
      },
    }
  )
}

async function createBackup(historyId) {
  await backupPersistor.sendStream(
    projectBlobsBucket,
    makeProjectKey(historyId, 'a'.repeat(40)),
    Stream.Readable.from(['blob a']),
    { contentLength: 6 }
  )
  await backupPersistor.sendStream(
    chunksBucket,
    projectKey.format(historyId) + '/111',
    Stream.Readable.from(['chunk 1']),
    { contentLength: 7 }
  )
}

async function listBackup(historyId) {
  const prefix = projectKey.format(historyId) + '/'
  const keys = []
  for (const bucket of [deksBucket, chunksBucket, projectBlobsBucket]) {
    keys.push(...(await backupPersistor.listDirectoryKeys(bucket, prefix)))
  }
  return keys
}

async function insertDeletedProject(historyId, project = null) {
  await db.collection('deletedProjects').insertOne({
    project,
    deleterData: {
      deletedProjectId: new ObjectId(),
      deletedAt: new Date(),
      deletedProjectOverleafHistoryId: historyId,
    },
  })
}

describe('delete_expired_project_backups script', function () {
  let historyId

  beforeEach(cleanup.everything)
  beforeEach(async function () {
    historyId = new ObjectId().toString()
    await createBackup(historyId)
  })

  it('deletes the backup of an expired project', async function () {
    await insertDeletedProject(historyId)
    await runScript()
    expect(await listBackup(historyId)).to.deep.equal([])
  })

  it('deletes the blobs left behind by a partial deletion', async function () {
    await insertDeletedProject(historyId)
    // Deleting the chunks takes the DEK with it.
    await backupPersistor.deleteDirectory(
      chunksBucket,
      projectKey.format(historyId) + '/'
    )
    expect(await listBackup(historyId)).to.have.length(1)
    await runScript()
    expect(await listBackup(historyId)).to.deep.equal([])
  })

  it('keeps the backup of a soft deleted project', async function () {
    await insertDeletedProject(historyId, { _id: new ObjectId() })
    await runScript()
    expect(await listBackup(historyId)).to.have.length(3)
  })

  it('keeps the backup of a live project', async function () {
    await runScript()
    expect(await listBackup(historyId)).to.have.length(3)
  })
})
