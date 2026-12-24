/**
 * web's instance of the shared @overleaf/editor-core/lib/client.
 */

import Settings from '@overleaf/settings'
import { HistoryV1Client } from '@overleaf/editor-core/lib/client'

export const client = new HistoryV1Client({
  url: Settings.apis.v1_history.url,
  user: Settings.apis.v1_history.user,
  pass: Settings.apis.v1_history.pass,
})

export default client
