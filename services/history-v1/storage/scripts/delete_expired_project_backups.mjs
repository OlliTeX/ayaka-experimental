#!/usr/bin/env node

// Delete the backups of expired projects. In production, web asks the backup
// deletion service to do this when it expires a project. The dev env has no
// such service. This walks all the deleted projects, so it is for the dev env
// only.

import { promisify } from 'node:util'
import Settings from '@overleaf/settings'
import projectKey from '@overleaf/object-persistor/src/ProjectKey.js'
import { batchedUpdate } from '@overleaf/mongo-utils/batchedUpdate.js'
import { promiseMapWithLimit } from '@overleaf/promise-utils'
import {
  backupPersistor,
  chunksBucket,
  projectBlobsBucket,
} from '../lib/backupPersistor.ts'
import {
  deleteProjectBackupCb,
  NotReadyToDelete,
} from '../lib/backupDeletion.ts'
import { db } from '../lib/mongodb.ts'

const deleteProjectBackup = promisify(deleteProjectBackupCb)

if (process.env.NODE_ENV !== 'development') {
  throw new Error('only available in the dev env')
}

// Look in every bucket: a deletion that failed part-way can leave blobs behind
// without the DEK.
const backedUpFolders = new Set()
for (const bucket of [
  Settings.backupStore.deksBucket,
  chunksBucket,
  projectBlobsBucket,
]) {
  for (const key of await backupPersistor.listDirectoryKeys(bucket, '')) {
    backedUpFolders.add(key.split('/').slice(0, 3).join('/'))
  }
}

let deleted = 0
let skipped = 0

async function processBatch(expiredProjects) {
  const backedUpProjects = expiredProjects.filter(({ deleterData }) => {
    const historyId = deleterData.deletedProjectOverleafHistoryId?.toString()
    return historyId && backedUpFolders.has(projectKey.format(historyId))
  })
  await promiseMapWithLimit(10, backedUpProjects, async ({ deleterData }) => {
    try {
      await deleteProjectBackup(deleterData.deletedProjectId.toString())
      deleted++
    } catch (err) {
      if (!(err instanceof NotReadyToDelete)) throw err
      skipped++
    }
  })
}

await batchedUpdate(
  db.collection('deletedProjects'),
  { project: null },
  processBatch,
  {
    'deleterData.deletedProjectId': 1,
    'deleterData.deletedProjectOverleafHistoryId': 1,
  },
  {},
  { trackProgress: async () => {} }
)
console.log(
  `Deleted the backups of ${deleted} expired projects, skipped ${skipped}, ${backedUpFolders.size} backups before`
)
process.exit()
