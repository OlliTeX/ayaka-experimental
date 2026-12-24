import { Binary, ObjectId } from 'mongodb'
import { projects, deletedProjects, backedUpBlobs } from '../mongodb.ts'
import OError from '@overleaf/o-error'
import type { FindOptions } from 'mongodb'

type FileTreeFolder = {
  _id?: unknown
  fileRefs?: Array<{ hash?: string } | null>
  folders?: Array<FileTreeFolder | null>
}

// List projects with pending backups older than the specified interval
export function listPendingBackups(
  timeIntervalMs: number = 0,
  limit: number | null = null
) {
  const cutoffTime = new Date(Date.now() - timeIntervalMs)
  const options: FindOptions = {
    projection: { 'overleaf.backup.pendingChangeAt': 1 },
    sort: { 'overleaf.backup.pendingChangeAt': 1 },
  }

  // Apply limit if provided
  if (limit) {
    options.limit = limit
  }

  const cursor = projects.find(
    {
      'overleaf.backup.pendingChangeAt': {
        $exists: true,
        $lt: cutoffTime,
      },
    },
    options
  )
  return cursor
}

// List projects that have never been backed up and are older than the specified interval
export function listUninitializedBackups(
  timeIntervalMs: number = 0,
  limit: number | null = null
) {
  const cutoffTimeInSeconds = (Date.now() - timeIntervalMs) / 1000
  const options: FindOptions = {
    projection: { _id: 1 },
    sort: { _id: 1 },
  }
  // Apply limit if provided
  if (limit) {
    options.limit = limit
  }
  const cursor = projects.find(
    {
      'overleaf.backup.lastBackedUpVersion': null,
      _id: {
        $lt: ObjectId.createFromTime(cutoffTimeInSeconds),
      },
    },
    options
  )
  return cursor
}

// Retrieve the history ID for a given project without giving direct access to the
// projects collection.

export async function getHistoryId(projectId: string) {
  const project = await projects.findOne(
    { _id: new ObjectId(projectId) },
    {
      projection: {
        'overleaf.history.id': 1,
      },
    }
  )
  if (!project) {
    throw new Error('Project not found')
  }
  return project.overleaf.history.id
}

export async function getBackupStatus(
  projectId: string,
  options: { includeRootFolder?: boolean } = {}
) {
  const projection: Record<string, 1> = {
    'overleaf.history': 1,
    'overleaf.backup': 1,
  }
  if (options.includeRootFolder) {
    projection.rootFolder = 1
  }
  const project = await projects.findOne(
    { _id: new ObjectId(projectId) },
    {
      projection,
    }
  )
  if (!project) {
    // Check whether the project was deleted
    const deletedProject = await deletedProjects.findOne({
      'deleterData.deletedProjectId': new ObjectId(projectId),
    })
    if (deletedProject) {
      throw new Error('Project deleted')
    }
    throw new Error('Project not found')
  }
  return {
    backupStatus: project.overleaf.backup,
    historyId: `${project.overleaf.history.id}`,
    currentEndVersion: project.overleaf.history.currentEndVersion,
    currentEndTimestamp: project.overleaf.history.currentEndTimestamp,
    ...(options.includeRootFolder && { rootFolder: project.rootFolder?.[0] }),
  }
}

/**
 * Recursively traverses the file tree and collects file hashes into a Set.
 *
 * @param rootFolder - The root folder object of the file tree.
 * @returns A Set containing all unique file hashes found in the file tree.
 */
export function getHashesFromFileTree(rootFolder: FileTreeFolder): Set<string> {
  const hashSet = new Set<string>()

  function processFolder(folder: FileTreeFolder) {
    for (const file of folder.fileRefs || []) {
      if (file?.hash) {
        hashSet.add(file.hash)
      }
    }

    for (const subfolder of folder.folders || []) {
      if (subfolder?._id) {
        processFolder(subfolder)
      }
    }
  }

  processFolder(rootFolder)

  return hashSet
}

export async function setBackupVersion(
  projectId: string,
  previousBackedUpVersion: number | null | undefined,
  currentBackedUpVersion: number,
  currentBackedUpAt: Date
): Promise<void> {
  // FIXME: include a check to handle race conditions
  // to make sure only one process updates the version numbers
  const result = await projects.updateOne(
    {
      _id: new ObjectId(projectId),
      'overleaf.backup.lastBackedUpVersion': previousBackedUpVersion,
    },
    {
      $set: {
        'overleaf.backup.lastBackedUpVersion': currentBackedUpVersion,
        'overleaf.backup.lastBackedUpAt': currentBackedUpAt,
      },
    }
  )
  if (result.matchedCount === 0 || result.modifiedCount === 0) {
    throw new OError('Failed to update backup version', {
      previousBackedUpVersion,
      currentBackedUpVersion,
      currentBackedUpAt,
      result,
    })
  }
}

export async function updateCurrentMetadataIfNotSet(
  projectId: string,
  latestChunkMetadata: { endVersion: number; endTimestamp?: Date | null }
): Promise<void> {
  await projects.updateOne(
    {
      _id: new ObjectId(projectId),
      'overleaf.history.currentEndVersion': { $exists: false },
      'overleaf.history.currentEndTimestamp': { $exists: false },
    },
    {
      $set: {
        'overleaf.history.currentEndVersion': latestChunkMetadata.endVersion,
        'overleaf.history.currentEndTimestamp':
          latestChunkMetadata.endTimestamp,
      },
    }
  )
}

/**
 * Updates the pending change timestamp for a project's backup status
 * @param projectId - The ID of the project to update
 * @param backupStartTime - The timestamp to set for pending changes
 *
 * If the project's last backed up version matches the current end version,
 * the pending change timestamp is removed. Otherwise, it's set to the provided
 * backup start time.
 */
export async function updatePendingChangeTimestamp(
  projectId: string,
  backupStartTime: Date
): Promise<void> {
  await projects.updateOne({ _id: new ObjectId(projectId) }, [
    {
      $set: {
        'overleaf.backup.pendingChangeAt': {
          $cond: {
            if: {
              $eq: [
                '$overleaf.backup.lastBackedUpVersion',
                '$overleaf.history.currentEndVersion',
              ],
            },
            then: '$$REMOVE',
            else: backupStartTime,
          },
        },
      },
    },
  ])
}

export async function getBackedUpBlobHashes(
  projectId: string
): Promise<Set<string>> {
  const result = await backedUpBlobs.findOne(
    { _id: new ObjectId(projectId) },
    { projection: { blobs: 1 } }
  )
  if (!result) {
    return new Set()
  }
  const hashes: string[] = result.blobs.map((b: Binary) =>
    // FIXME: use b.toString('hex'), which bson types without a cast
    // bson types the buffer as Uint8Array; under Node it is a Buffer
    (b.buffer as Buffer).toString('hex')
  )
  return new Set(hashes)
}

export async function unsetBackedUpBlobHashes(
  projectId: string,
  hashes: string[]
) {
  const binaryHashes = hashes.map(h => new Binary(Buffer.from(h, 'hex')))
  const result = await backedUpBlobs.findOneAndUpdate(
    { _id: new ObjectId(projectId) },
    {
      // FIXME: give backedUpBlobs a document type so $pullAll type-checks without suppression
      // @ts-expect-error the driver types $pullAll on an untyped Document as accepting no fields
      $pullAll: {
        blobs: binaryHashes,
      },
    },
    { returnDocument: 'after' }
  )
  if (result && result.blobs.length === 0) {
    await backedUpBlobs.deleteOne({
      _id: new ObjectId(projectId),
      blobs: { $size: 0 },
    })
  }
  return result
}
