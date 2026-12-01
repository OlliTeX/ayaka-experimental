import Settings from '@overleaf/settings'
import {
  allowedServers,
  isGrantedServer,
  serverNames,
  syncIntervalMs,
} from '@overleaf/nextcloud-sync/protocol'

// Optional allow-list of Nextcloud instances that may grant a login flow
// (gateway/child-instance deployments). Reuses the same validation as the
// configured server list, but is allowed to be empty.
function allowedGrantedServers(value) {
  const servers = (value ?? '')
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean)
    .map((server) => {
      const url = new URL(server)
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error(
          'NEXTCLOUD_SYNC_GRANTED_SERVERS entries must be HTTPS URLs'
        )
      return new URL(server).toString().replace(/\/$/, '')
    })
  return [...new Set(servers)]
}

// Deletion can also happen while an administrator has disabled the integration.
async function purgeMappings(filter) {
  const { getCollectionInternal } =
    await import('../../app/src/infrastructure/mongodb.mjs')
  const projects = await getCollectionInternal('nextcloudProjects')
  await projects.deleteMany(filter)
}

const purgeUser = (id) => purgeMappings({ userId: String(id) })
const cleanup = {
  projectExpired: (id) => purgeMappings({ projectId: String(id) }),
  expireDeletedUser: purgeUser,
  deleteUser: purgeUser,
}

let NextcloudModule = { hooks: { promises: cleanup } }

if (process.env.NEXTCLOUD_SYNC_ENABLED?.toLowerCase() === 'true') {
  const servers = allowedServers(process.env.NEXTCLOUD_SYNC_SERVERS)
  // Instances allowed to GRANT a login flow (gateway deployments where the
  // login is completed on a child instance). Empty list = the granted server
  // must be one of the configured servers (previous strict behaviour).
  const grantedServers = allowedGrantedServers(
    process.env.NEXTCLOUD_SYNC_GRANTED_SERVERS
  )
  Settings.nextcloudSync = {
    servers,
    grantedServers,
    serverNames: serverNames(servers, process.env.NEXTCLOUD_SYNC_SERVER_NAMES),
    interval: syncIntervalMs(
      process.env.NEXTCLOUD_SYNC_INTERVAL_SECONDS ?? 300
    ),
  }
  const [{ default: router }, { store }, { unlink }] =
    await Promise.all([
      import('./app/src/NextcloudRouter.mjs'),
      import('./app/src/NextcloudStore.mjs'),
      import('./app/src/NextcloudAccount.mjs'),
    ])
  NextcloudModule = {
    router,
    hooks: {
      promises: {
        ...cleanup,
        deleteUser: (id) => unlink(String(id), { forgetProjects: true }),
        projectContentChangedForSync: (id) => store.changed(String(id)),
      },
    },
  }
}

export default NextcloudModule
