# Storage topology — where each kind of data lives

Verified empirically against a running CE deployment (2026-12-07): mongo
collection inspection via an in-container script (`Settings.mongo.url`), plus
the service configs. This answers the "text in Mongo but S3 buckets empty —
intentional or wiring bug?" question: **the split is intentional and
configuration-driven, not a wiring bug.**

## The map

| Data | Where it lives | Controlled by |
| --- | --- | --- |
| **File-tree structure & file/folder NAMES** | **Embedded in the `projects` document — `rootFolder`** (nested `FolderSchema`: `name`, `docs[{name,_id}]`, `fileRefs`, sub-`folders`) | part of the project doc; survives restarts |
| Text file CONTENT | docstore service backend: **Mongo by default** (`BACKEND` env, `services/docstore/config/settings.defaults.cjs`); s3/gcs optional | `BACKEND` |
| docstore document index | `docs` collection (mongo): `_id`=entityId, `project_id`, `rev`, `lines`, `ranges`, `version` | — |
| Uploaded binary files | filestore service (`:3009`): backend `s3` when `AWS_ACCESS_KEY_ID`/`S3_BUCKET_CREDENTIALS` set (`services/filestore/config/settings.defaults.cjs` shim), else `fs` → the (legacy, usually empty) `files` collection | `BACKEND`/AWS vars for the service; `OVERLEAF_FILESTORE_BACKEND=s3` (+`OVERLEAF_FILESTORE_S3_*`) for the web-app-side mapping in `server-ce/config/settings.js` |
| Compile history blobs/chunks | project-history service: S3 when its history S3 env is configured, else mongo `projectHistoryBlobs`/`projectHistoryChunks` | history env |
| Real-time OT sessions, queues, rate limits | Redis (ephemeral) | — |
| User credentials/tokens | mongo collections: `wakaTimeUserCredentials`, `webdavusercredentials`, `githubSyncUserCredentials`, `gitlabSyncUserCredentials`, `giteaSyncUserCredentials`, `dropboxEntities`, `oauthAccessTokens`, … — access tokens encrypted with the per-provider cipher passwords (see `doc/deployment-pitfalls.md`) | per-provider `*_CIPHER_PASSWORD` env |

## Why the standalone `files` / `folders` collections are empty

They are legacy leftovers of the old storage layout. Current deployments keep
the tree inside `projects.rootFolder` — that is why "file names survived a
container restart but were visible in no standalone store": they were never in
a `files` collection, S3, or Redis; they are fields of the project document.

Query it like this (in-container, yarn PnP requires the workspace cwd):

```js
// docker cp probe.cjs overleaf:/overleaf/services/web/ && \
// docker exec -w /overleaf/services/web overleaf node probe.cjs
const Settings = require('@overleaf/settings')
const { MongoClient } = require('mongodb')
MongoClient.connect(Settings.mongo.url).then(async client => {
  const p = await client.db().collection('projects').findOne()
  console.log(JSON.stringify(p.rootFolder).slice(0, 300))
  await client.close()
})
```

## Why the S3 buckets stay empty with `OVERLEAF_FILESTORE_BACKEND=s3`

Nothing is broken: the filestore S3 backend only receives objects when files
are actually **uploaded** to a project (template uploads included). A deployment
that only creates text projects writes docstore content to Mongo (docstore
`BACKEND` default) and history blobs to S3 (when history S3 is configured) —
so user/template-file buckets correctly stay empty. Note the two config
surfaces must be set consistently: the filestore **service** reads `BACKEND` /
`AWS_*`, while the **web app** mapping reads `OVERLEAF_FILESTORE_BACKEND` /
`OVERLEAF_FILESTORE_S3_*` (`server-ce/config/settings.js`).
