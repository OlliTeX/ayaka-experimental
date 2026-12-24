// @ts-check

import logger from '@overleaf/logger'
import settings from '@overleaf/settings'
import { editorChangeIdentity } from '@overleaf/editor-core'
import EventLogger from './EventLogger.js'

/**
 * Whether this connection submitted the change. The editor id is client-supplied,
 * so the author has to match as well.
 *
 * NOTE: assumes no two open tabs share an editor id. Where they do, as a duplicated
 * tab going on under its sessionStorage id without a Web Lock, each sees the other's
 * changes only when it next fetches.
 */
function isSubmitter(client, identity) {
  return (
    client.historyClientId === identity.historyClientId &&
    client.ol_context.history_author === identity.author
  )
}

export default {
  handleAppliedChangeMessage(io, message, roomId) {
    if (message._id && settings.checkEventOrder) {
      const status = EventLogger.checkEventOrder(
        'history-ot-applied',
        message._id
      )
      if (status === 'duplicate') {
        return // skip duplicate events
      }
    }

    const clientList = io.sockets.clients(roomId)
    // avoid unnecessary work if no clients are connected
    if (clientList.length === 0) {
      return
    }

    const { baseVersion, change } = message
    // Null for a change no editor client submitted, or one whose
    // historyClientId was trimmed.
    const identity = editorChangeIdentity(change)

    logger.debug(
      {
        roomId,
        baseVersion,
        historyClientId: identity?.historyClientId,
        socketIoClients: clientList.map(client => client.id),
      },
      'distributing history-ot change to clients'
    )

    const seen = new Set()
    // send messages only to unique clients (due to duplicate entries in io.sockets.clients)
    for (const client of clientList) {
      if (seen.has(client.id)) {
        continue
      }
      seen.add(client.id)

      if (identity && isSubmitter(client, identity)) {
        // It learns where the change landed from its rpc response. A connection
        // that took the id over, on a reconnect or from a closed tab, learns it
        // from the fetch or resend that follows, or, where the closed tab's
        // `HistoryOtProjectClient.fail()` cleared its stored work, at its next fetch.
        continue
      }
      client.emit('historyOtUpdateApplied', { baseVersion, change })
    }
  },
}
