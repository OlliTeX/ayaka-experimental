import fs from 'node:fs'
import Path from 'node:path'
import _ from 'lodash'
import Settings from '@overleaf/settings'
import { SecretManagerServiceClient } from '@google-cloud/secret-manager'
import OError from '@overleaf/o-error'
import {
  PerProjectEncryptedS3Persistor,
  RootKeyEncryptionKey,
} from '@overleaf/object-persistor/src/PerProjectEncryptedS3Persistor.js'
import { HistoryStore } from './history_store.ts'

const persistorConfig = _.cloneDeep(Settings.backupPersistor)
const { chunksBucket, deksBucket, globalBlobsBucket, projectBlobsBucket } =
  Settings.backupStore

export { chunksBucket, globalBlobsBucket, projectBlobsBucket }

// array of CA, either inlined or on disk
if (persistorConfig.s3SSEC.ca) {
  persistorConfig.s3SSEC.ca = persistorConfig.s3SSEC.ca.map((ca: string) =>
    ca.startsWith('/') ? fs.readFileSync(ca) : ca
  )
}

let getRawRootKeyEncryptionKeys: () => Promise<string> | string

if ((process.env.NODE_ENV || 'production') === 'production') {
  ;[persistorConfig.s3SSEC.key, persistorConfig.s3SSEC.secret] = (
    await loadFromSecretsManager(
      process.env.BACKUP_AWS_CREDENTIALS || '',
      'BACKUP_AWS_CREDENTIALS'
    )
  ).split(':')
  getRawRootKeyEncryptionKeys = () =>
    loadFromSecretsManager(
      persistorConfig.keyEncryptionKeys,
      'BACKUP_KEY_ENCRYPTION_KEYS'
    )
} else {
  getRawRootKeyEncryptionKeys = () => persistorConfig.keyEncryptionKeys
}

export const DELETION_ONLY = persistorConfig.keyEncryptionKeys === 'none'
if (DELETION_ONLY) {
  // For Backup-deleter; should not encrypt or read data; deleting does not need key.
  getRawRootKeyEncryptionKeys = () => new Promise(_resolve => {})
}

const PROJECT_FOLDER_REGEX =
  /^\d{3}\/\d{3}\/\d{3,}\/|[0-9a-f]{3}\/[0-9a-f]{3}\/[0-9a-f]{18}\/$/

export function pathToProjectFolder(bucketName: string, path: string): string {
  switch (bucketName) {
    case deksBucket:
    case chunksBucket:
    case projectBlobsBucket: {
      const projectFolder = Path.join(...path.split('/').slice(0, 3)) + '/'
      if (!PROJECT_FOLDER_REGEX.test(projectFolder)) {
        throw new OError('invalid project folder', { bucketName, path })
      }
      return projectFolder
    }
    default:
      throw new Error(`${bucketName} does not store per-project files`)
  }
}

async function loadFromSecretsManager(
  name: string,
  label: string
): Promise<string> {
  const client = new SecretManagerServiceClient()
  const [version] = await client.accessSecretVersion({ name })
  if (!version.payload?.data) throw new Error(`empty secret: ${label}`)
  return version.payload.data.toString()
}

async function getRootKeyEncryptionKeys(): Promise<RootKeyEncryptionKey[]> {
  // FIXME: parse the root key encryption keys with zod instead of annotating the untyped JSON
  return JSON.parse(await getRawRootKeyEncryptionKeys()).map(
    ({ key, salt }: { key: string; salt: string }) => {
      return new RootKeyEncryptionKey(
        Buffer.from(key, 'base64'),
        Buffer.from(salt, 'base64')
      )
    }
  )
}

export const backupPersistor = new PerProjectEncryptedS3Persistor({
  ...persistorConfig.s3SSEC,
  dataEncryptionKeyBucketName: deksBucket,
  pathToProjectFolder,
  getRootKeyEncryptionKeys,
  storageClass: {
    [deksBucket]: 'STANDARD',
    [chunksBucket]: persistorConfig.tieringStorageClass,
    [projectBlobsBucket]: persistorConfig.tieringStorageClass,
  },
})

export const backupHistoryStore = new HistoryStore(
  backupPersistor,
  chunksBucket
)
