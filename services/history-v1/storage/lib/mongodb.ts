import Metrics from '@overleaf/metrics'

import MongoUtils from '@overleaf/mongo-utils'
import Settings from '@overleaf/settings'
import { MongoClient } from 'mongodb'
import type { Binary, ObjectId } from 'mongodb'

export type BlobRecord = {
  h: Binary
  b: number
  s?: number
}

/** Buckets of blob records, keyed by a prefix of the blob hash */
export type BlobBuckets = Record<string, BlobRecord[]>

export type ProjectBlobsDocument = {
  _id: ObjectId
  blobs: BlobBuckets
}

/** The _id is the project id followed by `0` and the hex shard key, as bytes */
export type ShardedBlobsDocument = {
  _id: Binary
  blobs: BlobBuckets
}

export type GlobalBlobDocument = {
  _id: string
  byteLength: number
  stringLength?: number
  demoted?: boolean
}

export const client = new MongoClient(Settings.mongo.url)
export const db = client.db()

export const chunks = db.collection('projectHistoryChunks')
export const blobs = db.collection<ProjectBlobsDocument>('projectHistoryBlobs')
export const globalBlobs = db.collection<GlobalBlobDocument>(
  'projectHistoryGlobalBlobs'
)
export const shardedBlobs = db.collection<ShardedBlobsDocument>(
  'projectHistoryShardedBlobs'
)
export const projects = db.collection('projects')
export const users = db.collection('users')
export const deletedProjects = db.collection('deletedProjects')
// Temporary collection for tracking progress of backed up old blobs (without a hash).
// The initial sync process will be able to skip over these.
// Schema: _id: projectId, blobs: [Binary]
export const backedUpBlobs = db.collection('projectHistoryBackedUpBlobs')

Metrics.mongodb.monitor(client)

export async function cleanupTestDatabase() {
  await MongoUtils.cleanupTestDatabase(client)
}
