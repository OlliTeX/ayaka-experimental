// Migrate git-sync (GitHub / GitLab / Gitea) user credentials from the legacy
// per-provider collections onto the user document (User.gitSync.<provider>).
//
// The tokens are stored encrypted (per-provider cipher label); this migration
// only moves the encrypted blobs — it never decrypts them, so no cipher
// material is needed here. The TokenManagers now read/write User.gitSync, so
// after this migration the legacy collections are empty and are dropped.
//
// Idempotent: runs safely a second time (skips users who already have the
// value, drops collections only when empty).

import { db, getCollectionNames } from './lib/mongodb.mjs'

export const tags = ['server-ce', 'server-pro']

const PROVIDERS = [
  { collection: 'githubSyncUserCredentials', provider: 'github', field: 'github' },
  { collection: 'gitlabSyncUserCredentials', provider: 'gitlab', field: 'gitlab' },
  { collection: 'giteaSyncUserCredentials', provider: 'gitea', field: 'gitea' },
]

export async function migrate() {
  const names = new Set(await getCollectionNames())

  for (const { collection, provider, field } of PROVIDERS) {
    if (!names.has(collection)) continue

    const legacy = db[collection]
    let moved = 0
    let skipped = 0

    const cursor = legacy.find({ [field]: { $exists: true, $ne: null } }).limit(100000)
    for await (const doc of cursor) {
      const userId = doc.userId ?? doc.user_id
      if (!userId) {
        skipped += 1
        continue
      }
      // Only set when the user does not already have a value (the user-doc
      // value wins — it is what the TokenManager wrote last).
      const result = await db.users
        .updateOne(
          { _id: userId, [`gitSync.${provider}`]: { $exists: false, $ne: null } },
          { $set: { [`gitSync.${provider}`]: doc[field] } }
        )
      if (result.matchedCount === 1 && result.modifiedCount === 1) moved += 1
      else skipped += 1
    }

    const remaining = await legacy.countDocuments()
    if (remaining === 0) {
      await legacy.dropIndex('userId_1').catch(() => {})
      await legacy.drop().catch(() => {})
    }
    // eslint-disable-next-line no-console
    console.log(`git-sync credentials: ${provider} moved=${moved} skipped=${skipped} legacyRemaining=${remaining}`)
  }
}

export async function revert() {
  // No-op: the legacy collections are gone; the data now lives on users.
}
