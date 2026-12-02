import { MongoClient } from 'mongodb'
import Settings from '@overleaf/settings'
import RedisWrapper from '@overleaf/redis-wrapper'
import { createFolderLocker } from './FolderReservations.mjs'
import { SyncStore } from './SyncStore.mjs'

export const client = new MongoClient(Settings.mongo.url, {
  ...Settings.mongo.options,
  appName: 'nextcloud-sync',
})
export const redisClient = RedisWrapper.createClient({
  ...Settings.redis.lock,
  lazyConnect: true,
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  commandTimeout: 5000,
})
const db = client.db()
const { servers, interval, grantedServers = [] } = Settings.nextcloudSync
export const store = new SyncStore(
  db.collection('users'),
  db.collection('nextcloudProjects'),
  // Accounts may be linked to a gateway child instance (overleaf-cep#282).
  [...servers, ...grantedServers],
  interval,
  db.collection('projects'),
  createFolderLocker(redisClient)
)
