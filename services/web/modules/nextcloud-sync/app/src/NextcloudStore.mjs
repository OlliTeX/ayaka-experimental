import {
  connectionPromise,
  db,
  getCollectionInternal,
} from '../../../../app/src/infrastructure/mongodb.mjs'
import createEncryptor from '../../../git-sync/common/app/src/AccessTokenEncryptorHelper.mjs'
import { WebProjectStore } from './WebProjectStore.mjs'
import Settings from '@overleaf/settings'

const { servers, interval, grantedServers = [] } = Settings.nextcloudSync
export const encryptor = createEncryptor('nextcloud')
export const store = new WebProjectStore(
  db.users,
  await getCollectionInternal('nextcloudProjects'),
  // Accounts may be linked to a gateway child instance (overleaf-cep#282),
  // so the store must know both configured and granted servers.
  [...servers, ...grantedServers],
  interval,
  await connectionPromise
)
